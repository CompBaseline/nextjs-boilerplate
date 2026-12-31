"use client";

import { useCallback, useState } from "react";

import type { RowActionAnswer } from "./use-row-action-state";

/**
 * 一覧の上に、まだ出しておく結果を選ぶ。
 *
 * @remarks
 * 一覧が表示された場所から離れると、離れる前に届いていた結果を下げます。離れた後に届いた結果と、
 * 一覧が出ないまま通り過ぎた場所で届いた結果は残します。
 *
 * @typeParam S - 操作が返す結果の型
 * @param answers - 届いた結果。新しい順
 * @param place - いま見ている一覧の場所
 * @returns 出しておく結果（新しい順）と、いまの場所の一覧が表示されたことを知らせる関数
 */
export function useUnreadAnswers<S>(
  answers: readonly [RowActionAnswer<S>, ...RowActionAnswer<S>[]],
  place: string,
): readonly [unread: readonly RowActionAnswer<S>[], reportListed: () => void] {
  const { order } = answers[0];
  const [seen, setSeen] = useState({ place, order, readThrough: 0, listed: false });
  const moved = seen.place !== place;
  const readThrough = moved && seen.listed ? seen.order : seen.readThrough;

  if (moved || seen.order !== order) {
    setSeen({ place, order, readThrough, listed: !moved && seen.listed });
  }

  const reportListed = useCallback(
    () =>
      setSeen((latest) =>
        latest.place === place && !latest.listed ? { ...latest, listed: true } : latest,
      ),
    [place],
  );

  return [answers.filter((answer) => answer.order > readThrough), reportListed];
}
