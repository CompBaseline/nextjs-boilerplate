"use client";

import { useCallback, useState } from "react";

import type { RowActionAnswer } from "./use-row-action-state";

/**
 * 一覧の上に、まだ出しておく結果を選ぶ。
 *
 * @remarks
 * 場所が変わると、一覧と一緒に表示された結果を下げます。一覧が出ていない間に届いた結果は、まだ
 * 読まれていないので、場所が変わっても残します。
 *
 * @typeParam S - 操作が返す結果の型
 * @param answers - 届いた結果。新しい順
 * @param place - いま見ている一覧の場所
 * @returns 出しておく結果（新しい順）と、いまの結果が一覧と一緒に表示されたことを知らせる関数。
 *   関数は結果が届くたびに替わるので、一覧はそのたびに呼ぶ
 */
export function useUnreadAnswers<S>(
  answers: readonly [RowActionAnswer<S>, ...RowActionAnswer<S>[]],
  place: string,
): readonly [unread: readonly RowActionAnswer<S>[], reportListed: () => void] {
  const { order } = answers[0];
  const [seen, setSeen] = useState({ place, listedOrder: 0, readThrough: 0 });
  const readThrough = seen.place === place ? seen.readThrough : seen.listedOrder;

  if (seen.place !== place) setSeen({ ...seen, place, readThrough });

  const reportListed = useCallback(
    () =>
      setSeen((latest) =>
        latest.listedOrder < order ? { ...latest, listedOrder: order } : latest,
      ),
    [order],
  );

  return [answers.filter((answer) => answer.order > readThrough), reportListed];
}
