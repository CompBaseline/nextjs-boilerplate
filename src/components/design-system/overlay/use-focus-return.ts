"use client";

import { useCallback, useRef } from "react";

import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";

/** {@link useFocusReturn} が受け取り、合成して返す auto focus の handler。Radix の Content と同じ形。 */
export type FocusReturnHandlers = {
  /** 呼び出し側が Content に渡した handler。先に呼ばれ、`preventDefault()` すると focus を動かさない。 */
  onOpenAutoFocus?: (event: Event) => void;
  /** 呼び出し側が Content に渡した handler。先に呼ばれ、`preventDefault()` すると focus を動かさない。 */
  onCloseAutoFocus?: (event: Event) => void;
};

/** 閉じたときの戻し先。 */
type FocusReturn = {
  /** 開いたときに focus があった要素。 */
  readonly invoker: HTMLElement;
  /** `invoker` が focus を受けられないときに戻す、focus を受けられる祖先。近い順。 */
  readonly ancestors: readonly HTMLElement[];
};

/**
 * focus を受けられる祖先を、近い順に集める。
 *
 * @param element - 起点の要素
 * @returns `tabindex` を持つ祖先
 */
function focusableAncestorsOf(element: HTMLElement): readonly HTMLElement[] {
  const nearest = element.parentElement?.closest<HTMLElement>("[tabindex]") ?? null;

  return nearest === null ? [] : [nearest, ...focusableAncestorsOf(nearest)];
}

/**
 * 開いたときに focus があった要素から、閉じたときの戻し先を記録する。
 *
 * @remarks
 * `body` にあったときは記録せず、Radix の既定の戻し先に任せる。
 *
 * @param element - 開いたときに focus があった要素
 * @returns 戻し先。記録しないときは null
 */
function focusReturnFrom(element: Element | null): FocusReturn | null {
  if (!(element instanceof HTMLElement) || element === element.ownerDocument.body) return null;

  return { invoker: element, ancestors: focusableAncestorsOf(element) };
}

/**
 * 記録した戻し先のうち、focus を受けられる最初のものへ focus を移す。
 *
 * @remarks
 * 最も近い祖先も受けられないときは、focus がほかの要素に無い場合だけ、その外側の祖先へ移す。
 *
 * @param focusReturn - 開いたときに記録した戻し先
 * @returns focus を移せたか。受けた要素が別の要素へ渡した場合も、移せたとみなす
 */
function moveFocusBack(focusReturn: FocusReturn): boolean {
  const [nearest, ...outer] = focusReturn.ancestors;

  return [focusReturn.invoker, nearest, ...outer].some((candidate, index) => {
    const before = document.activeElement;

    if (index > 1 && before !== document.body) return false;

    candidate?.focus();

    const after = document.activeElement;

    return after !== document.body && (after !== before || candidate === after);
  });
}

/**
 * modal を閉じたとき、開いたときに focus があった要素へ focus を戻す handler を作る。
 *
 * @remarks
 * 規則と理由は `src/components/README.md` の "Surfaces Layered over the Content" が持つ。
 * 呼び出し側の handler は先に呼び、そこで `preventDefault()` されたら focus を動かさない。
 * 隠れている間に開くと Radix は focus を中へ移せないので、見えた後に面そのものへ移す。
 *
 * @returns Content の `onOpenAutoFocus` / `onCloseAutoFocus` に渡す handler
 */
export function useFocusReturn({
  onOpenAutoFocus,
  onCloseAutoFocus,
}: FocusReturnHandlers): Required<FocusReturnHandlers> {
  const focusReturn = useRef<FocusReturn | null>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();

  /** 開いたときに focus があった要素を記録し、呼び出し側の handler を呼ぶ。 */
  const rememberInvoker = useCallback(
    (event: Event) => {
      focusReturn.current = focusReturnFrom(readFocused());
      onOpenAutoFocus?.(event);
      if (event.defaultPrevented) return;

      const { target: surface } = event;
      runWhenShown((isDelayed) => {
        if (!isDelayed || !(surface instanceof HTMLElement)) return;
        if (!surface.contains(document.activeElement)) surface.focus();
      });
    },
    [onOpenAutoFocus, readFocused, runWhenShown],
  );

  /** 呼び出し側の handler を呼んだうえで、記録した戻し先へ focus を戻す。 */
  const returnFocus = useCallback(
    (event: Event) => {
      onCloseAutoFocus?.(event);

      const recorded = focusReturn.current;

      focusReturn.current = null;

      if (event.defaultPrevented || recorded === null) return;

      runWhenShown((isDelayed) => {
        if (isDelayed && !isUnfocused(document.activeElement)) return;
        if (moveFocusBack(recorded)) event.preventDefault();
      });
    },
    [onCloseAutoFocus, runWhenShown],
  );

  return { onCloseAutoFocus: returnFocus, onOpenAutoFocus: rememberInvoker };
}
