"use client";

import { useCallback, useRef } from "react";

/** {@link useRunAfterClose} が返す関数。 */
export type RunAfterClose = {
  /** 選ばれた操作を、メニューが閉じるまで預かる。項目の `onSelect` から呼ぶ。 */
  readonly choose: (run: () => void) => void;
  /** 預かった操作を 1 度だけ実行する。メニューの Content の `onCloseAutoFocus` に渡す。 */
  readonly runChosen: () => void;
};

/**
 * メニューで選んだ操作を、メニューが閉じて、focus を trigger へ戻す処理が済んでから実行する。
 *
 * @remarks
 * 確認や入力の面を開く操作に使う。面は開いたときに focus があった要素へ戻すので、メニューの項目に
 * focus が残るうちに開くと、閉じた後の戻り先が無くなる。
 *
 * trigger が画面から外れていて focus を戻せないときも、預かった操作は実行する。
 *
 * @returns 操作を預ける関数と、閉じたときに実行する関数
 */
export function useRunAfterClose(): RunAfterClose {
  const chosen = useRef<(() => void) | null>(null);

  const choose = useCallback((run: () => void) => {
    chosen.current = run;
  }, []);

  const runChosen = useCallback(() => {
    const run = chosen.current;

    chosen.current = null;

    // Radix は、これを呼んだ後、同じ task の中で trigger へ focus を戻す。
    if (run !== null) queueMicrotask(run);
  }, []);

  return { choose, runChosen };
}
