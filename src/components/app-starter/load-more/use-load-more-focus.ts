"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";

import type { LoadMoreState } from "./load-more.definition";

/** {@link useLoadMoreFocus} の指定。 */
export type LoadMoreFocusOptions = {
  /** 続きの読み込みの状態。 */
  readonly state: LoadMoreState;
  /** 読み込み済みの件数。 */
  readonly count: number;
  /** `LoadMore` に渡す目印。 */
  readonly sentinelRef: RefObject<HTMLElement | null>;
};

/** 読み直した後の focus を扱う口。 */
export type LoadMoreFocus = {
  /** `LoadMore` へ渡す状態。 */
  readonly state: LoadMoreState;
  /** 項目を直下に並べる要素に付ける。 */
  readonly listRef: RefObject<HTMLUListElement | null>;
  /** 件数を伝える要素に付ける。`tabIndex` を持たせる。 */
  readonly countRef: RefObject<HTMLParagraphElement | null>;
};

/**
 * 読み直す操作が消えても、focus を失わせない。
 *
 * @remarks
 * 押したら、読み込んでいる間は `LoadMore` の枠に置きます。続きが足されたら最初に足された項目へ、また
 * 失敗したら読み直す操作へ移します。何も足されずに読み終えたら、件数へ移します。
 *
 * 待つ間に利用者がほかへ移ったら、動かしません。
 *
 * @param options - 続きの読み込みの状態と件数、`LoadMore` の目印
 * @returns `LoadMore` へ渡す状態と、一覧の側に付ける ref
 */
export function useLoadMoreFocus({
  state,
  count,
  sentinelRef,
}: LoadMoreFocusOptions): LoadMoreFocus {
  const listRef = useRef<HTMLUListElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const waitingRef = useRef<{ readonly from: number; readonly release: () => void } | null>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();

  /** 消える前の操作から枠へ focus を移し、利用者がほかへ移ったら忘れる。 */
  const wait = () => {
    const frame = sentinelRef.current;
    const listening = new AbortController();
    /** 待つのをやめ、focus の見張りも外す。 */
    const release = () => {
      listening.abort();
      waitingRef.current = null;
    };

    frame?.focus({ preventScroll: true });
    frame?.addEventListener(
      "focusout",
      () => {
        queueMicrotask(() => {
          // 枠が消えたことと、中身を隠したことで外れたときは、覚えておく。
          if (frame.isConnected && readFocused() !== frame) release();
        });
      },
      { signal: listening.signal },
    );
    waitingRef.current = { from: count, release };
  };

  useLayoutEffect(() => {
    const waiting = waitingRef.current;
    if (waiting === null) return;

    const isReading = state.status === "idle" || state.status === "loading";
    if (isReading && count === waiting.from) return;

    waiting.release();
    runWhenShown(() => {
      const frame = sentinelRef.current;
      const active = document.activeElement;
      if (active !== frame && !isUnfocused(active)) return;

      const added = listRef.current?.children[waiting.from]?.querySelector("a");
      const target = added ?? frame?.querySelector("button") ?? frame ?? countRef.current;

      target?.focus({ preventScroll: true });
    });
  }, [count, runWhenShown, sentinelRef, state.status]);

  useEffect(() => () => waitingRef.current?.release(), []);

  if (state.status !== "failed") return { state, listRef, countRef };

  const { onRetry } = state;

  return {
    state: {
      status: "failed",
      onRetry: () => {
        wait();
        onRetry();
      },
    },
    listRef,
    countRef,
  };
}
