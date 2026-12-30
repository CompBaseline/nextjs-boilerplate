import type { ReadingPlace } from "../document-trail/use-document-trail";

/**
 * いま読んでいる位置を読み取る。
 *
 * @param surface - 文書を開いた面
 * @param link - 押されたリンク
 * @returns 戻ったときに渡す位置
 */
export function readPlace(surface: HTMLElement | null, link: HTMLElement): ReadingPlace {
  return { scrollTop: surface?.scrollTop ?? 0, link };
}

/**
 * 読んでいた位置と、押したリンクへの focus を戻す。
 *
 * @remarks
 * 離れている間に上の画像や図の高さが変わっていても、押したリンクは見える所に来る。
 *
 * @param surface - 文書を開いた面
 * @param place - 戻す位置
 */
export function restorePlace(surface: HTMLElement, { scrollTop, link }: ReadingPlace): void {
  surface.scrollTop = scrollTop;
  link.focus({ preventScroll: true });
  link.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * 面の先頭へ戻し、題へ focus する。
 *
 * @param surface - 文書を開いた面
 * @param title - 面の題
 */
export function goToTop(surface: HTMLElement | null, title: HTMLElement | null): void {
  if (surface !== null) {
    surface.scrollTop = 0;
  }

  title?.focus({ preventScroll: true });
}

/**
 * 錨が指す見出しへ送り、focus する。見出しが無ければ、位置を変えない。
 *
 * @remarks
 * 面は、たどった文書を隠して残している。`aria-hidden` の付いた文書の見出しは探さない。
 *
 * @param surface - 文書を開いた面
 * @param fragment - 錨。大文字と小文字は区別しない
 */
export function goToHeading(surface: HTMLElement | null, fragment: string): void {
  const headings = [
    ...(surface?.querySelectorAll<HTMLElement>(
      "[data-slot=visited-document]:not([aria-hidden]) [data-anchors]",
    ) ?? []),
  ];
  const heading = headings.find((candidate) =>
    String(candidate.dataset["anchors"]).split(" ").includes(fragment.toLowerCase()),
  );

  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: "start" });
}
