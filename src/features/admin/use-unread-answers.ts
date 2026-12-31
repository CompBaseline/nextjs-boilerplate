"use client";

import { useState } from "react";

import type { RowActionAnswer } from "./use-row-action-state";

/**
 * 一覧の上に、まだ出しておく結果を選ぶ。
 *
 * @remarks
 * 場所が変わると、変わる前に届いていた結果を下げます。変わった後に届いた結果は残します。
 *
 * @typeParam S - 操作が返す結果の型
 * @param answers - 届いた結果。新しい順
 * @param place - いま見ている一覧の場所
 * @returns 出しておく結果。新しい順
 */
export function useUnreadAnswers<S>(
  answers: readonly [RowActionAnswer<S>, ...RowActionAnswer<S>[]],
  place: string,
): readonly RowActionAnswer<S>[] {
  const { order } = answers[0];
  const [seen, setSeen] = useState({ place, order, readThrough: 0 });
  const readThrough = seen.place === place ? seen.readThrough : seen.order;

  if (seen.place !== place || seen.order !== order) setSeen({ place, order, readThrough });

  return answers.filter((answer) => answer.order > readThrough);
}
