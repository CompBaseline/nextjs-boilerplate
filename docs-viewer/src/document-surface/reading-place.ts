import type { ReadingPlace } from "../document-trail/use-document-trail";

/**
 * 文書の中のリンクのうち、ポータルの中で移るものを集める。
 *
 * @param surface - 文書を開いた面
 * @returns 書かれた順のリンク
 */
function followablesIn(surface: HTMLElement | null): HTMLElement[] {
  return [...(surface?.querySelectorAll<HTMLElement>("[data-document-link]") ?? [])];
}

/**
 * いま読んでいる位置を読み取る。
 *
 * @param surface - 文書を開いた面
 * @param link - 押されたリンク
 * @returns 戻ったときに渡す位置
 */
export function readPlace(surface: HTMLElement | null, link: HTMLElement): ReadingPlace {
  return {
    scrollTop: surface?.scrollTop ?? 0,
    linkIndex: followablesIn(surface).indexOf(link),
  };
}

/**
 * 読んでいた位置と、押したリンクへの focus を戻す。
 *
 * @param surface - 文書を開いた面
 * @param place - 戻す位置
 */
export function restorePlace(surface: HTMLElement, { scrollTop, linkIndex }: ReadingPlace): void {
  surface.scrollTop = scrollTop;
  followablesIn(surface)[linkIndex]?.focus({ preventScroll: true });
}

/**
 * 面の先頭へ戻し、題へ focus する。
 *
 * @param surface - 文書を開いた面
 * @param title - 面の題
 */
export function goToTop(surface: HTMLElement, title: HTMLElement | null): void {
  surface.scrollTop = 0;
  title?.focus({ preventScroll: true });
}

/**
 * 錨が指す見出しへ送り、focus する。見出しが無ければ、位置を変えない。
 *
 * @param surface - 文書を開いた面
 * @param fragment - 錨。大文字と小文字は区別しない
 */
export function goToHeading(surface: HTMLElement | null, fragment: string): void {
  const headings = [...(surface?.querySelectorAll<HTMLElement>("[data-anchors]") ?? [])];
  const heading = headings.find((candidate) =>
    String(candidate.dataset.anchors).split(" ").includes(fragment.toLowerCase()),
  );

  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
}
