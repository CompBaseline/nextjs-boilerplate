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
 * ほかの面が先に開いていても、描き先に開いた物を、支援技術から読めるようにする。
 *
 * @remarks
 * 先に開いた面は、そのとき在った描き先を、空のまま `aria-hidden` にします。後からそこに開いた物も、一緒に
 * 隠れたままになります。描き先に物が在る間だけ外し、空になったときに先の面がまだ開いていれば戻します。
 *
 * 見張るのをやめても、描き先そのものには戻しません。物を残したまま画面の裏に回り、戻ってきたときに、
 * 読めていた物をまた読めるようにするためです。
 *
 * @param layer - 文書に置いた描き先
 * @returns 見張るのをやめる関数
 */
export function keepOpenedReadable(layer: HTMLElement): () => void {
  watchedLayers.add(layer);
  if (isFilled(layer) && !layer.hasAttribute("aria-hidden")) unhide(layer);

  const observer = new MutationObserver((records) => {
    const added = records.flatMap(({ addedNodes }) => [...addedNodes]);
    if (added.some((node) => !watchedLayers.has(node) && node.hasChildNodes())) unhide(layer);
    if (!isFilled(layer)) openedLayers.delete(layer);
    hideEmptied();
  });
  observer.observe(layer, { childList: true });

  return () => {
    observer.disconnect();
    watchedLayers.delete(layer);
    openedLayers.delete(layer);
    unhidden.delete(layer);
    hideEmptied();
  };
}

/**
 * フォーカスがどこにも無いか。
 *
 * @param element - フォーカスのある要素
 * @returns 要素が無いか、`body` なら true
 */
export function isUnfocused(element: Element | null): boolean {
  return element === null || element === document.body;
}

/** 囲んでいる区画の中で、フォーカスを読み、移す口。 */
export type PersonalFocus = {
  /**
   * 中身が見えていればその場で行い、見えなければ預かって、見えた後に行う。中身が外れたら捨てる。
   * 預かった後に行うときは、処理へ true を渡す。
   */
  readonly runWhenShown: (task: (isDelayed: boolean) => void) => void;
  /** フォーカスのある要素を読む。見えなくしたためにフォーカスを失っていれば、失う前の要素を返す。 */
  readonly readFocused: () => Element | null;
};

/** 囲んでいる区画の {@link PersonalFocus}。囲まれていない場所では、いつも見えている物として動く。 */
export const PersonalFocusContext = createContext<PersonalFocus>({
  runWhenShown: (task) => task(false),
  readFocused: () => document.activeElement,
});

/**
 * 人ごとの中身の中で、フォーカスを読み、移す口を読む。
 *
 * @remarks
 * 見えなくした要素はフォーカスを受けません。操作の後にフォーカスを移す処理は `runWhenShown` に渡します。
 * 預かった後に行うときは、隠れている間にほかの所へ移った利用者から、フォーカスを奪わないようにします。
 *
 * @returns 口。中身が見えなくなっても、同じ物を返し続ける
 */
export function usePersonalFocus(): PersonalFocus {
  return useContext(PersonalFocusContext);
}
