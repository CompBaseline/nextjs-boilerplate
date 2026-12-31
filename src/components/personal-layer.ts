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

/**
 * ほかの面が先に開いていても、描き先に開いた物を、支援技術から読めるようにする。
 *
 * @remarks
 * 先に開いた面は、そのとき在った描き先を、空のまま `aria-hidden` にします。後からそこに開いた物も、一緒に
 * 隠れたままになります。描き先に物が在る間だけ外し、空になったときに先の面がまだ開いていれば戻します。
 *
 * @param layer - 描き先
 * @returns 見張るのをやめる関数。外した `aria-hidden` も戻す
 */
export function keepOpenedReadable(layer: HTMLElement): () => void {
  const unhidden = new Set<Element>();
  /** 描き先と、それを囲む要素から、`aria-hidden` を外す。 */
  const unhide = () => {
    for (let place: Element | null = layer; place !== null; place = place.parentElement) {
      if (place.hasAttribute(BEHIND_ATTRIBUTE) && place.hasAttribute("aria-hidden")) {
        place.removeAttribute("aria-hidden");
        unhidden.add(place);
      }
    }
  };
  /** 外した `aria-hidden` を、先の面がまだ開いている所へ戻す。 */
  const hideAgain = () => {
    for (const place of unhidden) {
      if (place.hasAttribute(BEHIND_ATTRIBUTE)) place.setAttribute("aria-hidden", "true");
    }
    unhidden.clear();
  };
  const observer = new MutationObserver((records) => {
    const added = records.flatMap(({ addedNodes }) => [...addedNodes]);
    if (added.some((node) => node.hasChildNodes())) unhide();
    if (![...layer.childNodes].some((node) => node.hasChildNodes())) hideAgain();
  });
  observer.observe(layer, { childList: true });

  return () => {
    observer.disconnect();
    hideAgain();
  };
}
