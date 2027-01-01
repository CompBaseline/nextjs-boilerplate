"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import { isUnfocused, usePersonalFocus } from "./personal-layer";

/** {@link useFocusHandover} の指定。 */
export type FocusHandoverOptions = {
  /** 操作を出しているか。false になった描画で、操作が消える。 */
  readonly isOffered: boolean;
  /** 操作を囲む要素。操作が消えても残る物を渡す。 */
  readonly withinRef: RefObject<HTMLElement | null>;
  /** focus の移し先。`tabIndex` を持つ要素を渡す。 */
  readonly toRef: RefObject<HTMLElement | null>;
};

/**
 * 操作が focus を持ったまま消えたら、focus を決めた所へ移す。
 *
 * @remarks
 * 利用者が先に focus を外していたときと、画面が裏に回っている間に消えたときは、動かしません。人ごとの
 * 中身を見えなくしている間に消えたら、見えた後に移します。
 *
 * @param options - 操作を出しているかと、囲む要素と移し先
 */
export function useFocusHandover({ isOffered, withinRef, toRef }: FocusHandoverOptions): void {
  const focusedRef = useRef<Element | null>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();

  useEffect(() => {
    const within = withinRef.current;

    /** 囲みの中で、いま focus を持つ要素を覚える。 */
    const note = () => {
      focusedRef.current = document.activeElement;
    };
    /** 利用者が focus を外したら忘れる。要素が消えたことで外れたときは、まだ覚えておく。 */
    const forget = () => {
      const left = focusedRef.current;

      queueMicrotask(() => {
        if (left?.isConnected && focusedRef.current === left && readFocused() !== left) {
          focusedRef.current = null;
        }
      });
    };

    if (within?.contains(document.activeElement)) {
      note();
    }

    within?.addEventListener("focusin", note);
    within?.addEventListener("focusout", forget);

    return () => {
      within?.removeEventListener("focusin", note);
      within?.removeEventListener("focusout", forget);
      focusedRef.current = null;
    };
  }, [readFocused, withinRef]);

  useLayoutEffect(() => {
    if (isOffered) {
      return;
    }

    // 操作が focus を持ったまま消えると、focus は body へ落ちる。取り直しで消えたときも同じになる。
    const isRemoved = focusedRef.current?.isConnected === false;

    focusedRef.current = null;

    if (isRemoved) {
      runWhenShown(() => {
        if (isUnfocused(document.activeElement)) toRef.current?.focus({ preventScroll: true });
      });
    }
  }, [isOffered, runWhenShown, toRef]);
}
