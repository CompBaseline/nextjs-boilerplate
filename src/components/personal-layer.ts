"use client";

import { createContext, useContext } from "react";

/** 人ごとの中身から開いた層の描き先。囲まれていない場所では null。 */
export const PersonalLayer = createContext<HTMLElement | null>(null);

/**
 * 層を描く先を読む。`Portal` の `container` に渡す。
 *
 * @returns 人ごとの中身の中なら、その中身と一緒に隠れる要素。外なら undefined で、`Portal` の既定に任せる
 */
export function usePersonalLayer(): HTMLElement | undefined {
  return useContext(PersonalLayer) ?? undefined;
}

/** ほかの面が開いている間、Radix が背後の要素に付ける印。面がすべて閉じると外れる。 */
const BEHIND_ATTRIBUTE = "data-aria-hidden";

/** 見張っている描き先。 */
const watchedLayers = new Set<Node>();
/** 見張り始めた後に物が開き、まだ残っている描き先。 */
const openedLayers = new Set<HTMLElement>();
/** 開いた物を読めるようにした描き先。空になったら、先の面が開いているかを見て戻す。 */
const unhidden = new Set<Element>();

/** 見張っている間に、描き先を使わずに `body` へ開いた面。 */
const outerSurfaces = new WeakSet<Node>();
/** 同意の案内。これより前に在る描き先には、越えさせない。 */
const CONSENT_SELECTOR = '[data-slot^="consent-banner"]';
/** `body` の見張り。描き先がいくつあっても 1 つだけ置く。 */
let outerObserver: MutationObserver | null = null;

/**
 * 描き先に、中身のある物が在るかを調べる。内側に置いた別の描き先は数えない。
 *
 * @param layer - 描き先
 * @returns 在れば true
 */
function isFilled(layer: HTMLElement): boolean {
  return [...layer.childNodes].some((node) => !watchedLayers.has(node) && node.hasChildNodes());
}

/**
 * 何も開いていない描き先かを調べる。閉じる動きの途中の物は、外れるまで開いていると数える。
 *
 * @param node - 調べる物
 * @returns 描き先で、内側の描き先も含めて何も無ければ true
 */
function isVacant(node: Node): boolean {
  return watchedLayers.has(node) && [...node.childNodes].every(isVacant);
}

/**
 * 子のうち、何も開いていない描き先を、開いている物の後ろへ送る。
 *
 * @remarks
 * 面はどれも同じ重なりの帯に在り、後ろの物ほど上に描かれます。次に開く物を上に出すためです。
 * 開いている物を動かすと focus を失うので、動かすのは、何も無い描き先だけです。同意の案内が出ている間は、
 * 案内より前に在る描き先を、案内の後ろへは送りません。
 *
 * @param parent - 描き先の親
 */
function putVacantLast(parent: Element): void {
  const all = [...parent.children];
  const consent = all.findIndex((child) => child.matches(CONSENT_SELECTOR));
  const children = consent === -1 ? all : all.slice(0, consent);
  const last = children.findLast(
    (child) =>
      (watchedLayers.has(child) || watchedLayers.has(parent) || outerSurfaces.has(child)) &&
      !isVacant(child),
  );
  if (last === undefined) return;

  const moved = children.slice(0, children.indexOf(last)).filter(isVacant);
  if (moved.length > 0) last.after(...moved);
}

/**
 * 描き先の中と、それを囲む要素のそれぞれで、何も開いていない描き先を後ろへ送る。
 *
 * @param layer - 物の増減があった描き先
 */
function keepVacantLast(layer: HTMLElement): void {
  for (let place: Element | null = layer; place !== null; place = place.parentElement) {
    putVacantLast(place);
  }
}

/**
 * `body` に加わった要素を、描き先を使わずに開いた面とみなすかを決める。
 *
 * @param element - 加わった要素
 * @returns 描き先でも script や style でもなく、中身があれば true
 */
function isOuterSurface(element: Element): boolean {
  return (
    !watchedLayers.has(element) && element.hasChildNodes() && !element.matches("script, style")
  );
}

/** 描き先を使わずに開いた面の上にも、後から開いた物を出せるように、`body` を見張る。 */
function watchOuterSurfaces(): void {
  if (outerObserver !== null) return;
  outerObserver = new MutationObserver((records) => {
    const added = new Set(records.flatMap(({ addedNodes }) => [...addedNodes]));
    for (const child of document.body.children) {
      if (added.has(child) && isOuterSurface(child)) outerSurfaces.add(child);
    }
    putVacantLast(document.body);
  });
  outerObserver.observe(document.body, { childList: true });
}

/** 描き先が 1 つも無くなっていれば、`body` を見張るのをやめる。 */
function stopWatchingOuterSurfaces(): void {
  if (watchedLayers.size > 0) return;
  outerObserver?.disconnect();
  outerObserver = null;
}

/**
 * 物が開いた描き先と、それを囲む描き先から、`aria-hidden` を外す。
 *
 * @remarks
 * 描き先を隠すのは、ほかの面だけです。{@link BEHIND_ATTRIBUTE} では確かめません。面の実装は 2 つあって別々に
 * 数えるので、片方が閉じると、もう片方が開いたままでも外れるためです。
 *
 * @param layer - 物が開いた描き先
 */
function unhide(layer: HTMLElement): void {
  openedLayers.add(layer);
  for (let place: Element | null = layer; place !== null; place = place.parentElement) {
    if (!watchedLayers.has(place)) continue;
    place.removeAttribute("aria-hidden");
    unhidden.add(place);
  }
}

/** 開いた物が中に残っていない描き先のうち、先の面がまだ開いている所へ、外した `aria-hidden` を戻す。 */
function hideEmptied(): void {
  for (const place of unhidden) {
    if ([...openedLayers].some((layer) => place.contains(layer))) continue;
    unhidden.delete(place);
    if (place.hasAttribute(BEHIND_ATTRIBUTE)) place.setAttribute("aria-hidden", "true");
  }
}

/**
 * ほかの面が先に開いていても、描き先に開いた物を、その上に出し、支援技術からも読めるようにする。
 *
 * @remarks
 * 先に開いた面は、そのとき在った描き先を、空のまま `aria-hidden` にします。後からそこに開いた物も、一緒に
 * 隠れたままになります。描き先に物が在る間だけ外し、空になったときに先の面がまだ開いていれば戻します。
 *
 * 上に出すために、何も無い描き先を先に後ろへ送っておきます（{@link putVacantLast}）。物が残っている描き先の
 * 位置は変えないので、そこで続けて開いた物と、ほかの描き先の物との上下は、その位置で決まります。
 *
 * 見張るのをやめても、描き先そのものには戻しません。物を残したまま画面の裏に回り、戻ってきたときに、
 * 読めていた物をまた読めるようにするためです。
 *
 * @param layer - 文書に置いた描き先
 * @returns 見張るのをやめる関数
 */
export function keepOpenedReadable(layer: HTMLElement): () => void {
  watchedLayers.add(layer);
  if (!isVacant(layer)) keepVacantLast(layer);
  if (isFilled(layer) && !layer.hasAttribute("aria-hidden")) unhide(layer);

  const observer = new MutationObserver((records) => {
    const added = records.flatMap(({ addedNodes }) => [...addedNodes]);
    if (added.some((node) => !watchedLayers.has(node) && node.hasChildNodes())) unhide(layer);
    if (!isFilled(layer)) openedLayers.delete(layer);
    hideEmptied();
    keepVacantLast(layer);
  });
  observer.observe(layer, { childList: true });
  watchOuterSurfaces();

  return () => {
    observer.disconnect();
    watchedLayers.delete(layer);
    stopWatchingOuterSurfaces();
    openedLayers.delete(layer);
    unhidden.delete(layer);
    hideEmptied();
  };
}
