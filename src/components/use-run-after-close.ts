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
 * メニューで選んだ操作を、メニューが閉じて focus が trigger へ戻ってから実行する。
 *
 * @remarks
 * 操作が確認や入力の面を開くとき、面を閉じた後の focus を trigger へ戻せるのはこの順序のときだけ
 * である。順序は、Radix が `onCloseAutoFocus` を trigger へ focus を戻す処理より先に、同じ task の
 * 中で呼ぶことに依っている。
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

    if (run !== null) queueMicrotask(run);
  }, []);

  return { choose, runChosen };
}
