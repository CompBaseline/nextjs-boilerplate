"use client";

import { useCallback, useState } from "react";

import type { RowActionAnswer } from "./use-row-action-state";

/**
 * 一覧の上に、まだ出しておく結果を選ぶ。
 *
 * @remarks
 * 表示されている一覧から別の場所へ離れると、その一覧と一緒に表示された結果を下げます。一覧が出て
 * いない間に場所が変わったときは、利用者が離れたのではないので、何も下げません。
 *
 * @typeParam S - 操作が返す結果の型
 * @param answers - 届いた結果。新しい順。`order` は、届くたびに大きくなる
 * @param place - いま見ている一覧の場所
 * @returns 出しておく結果（新しい順）と、いまの結果が一覧と一緒に表示されたことを知らせる関数。
 *   関数は、一覧が外れたことを知らせる関数を返す。一覧は `useLayoutEffect` にこの関数を渡し、依存にも
 *   入れる。`useEffect` では、待機の境界が一覧を隠したことが伝わらない
 */
export function useUnreadAnswers<S>(
  answers: readonly [RowActionAnswer<S>, ...RowActionAnswer<S>[]],
  place: string,
): readonly [unread: readonly RowActionAnswer<S>[], reportListed: () => () => void] {
  const { order } = answers[0];
  const [seen, setSeen] = useState({ place, listed: false, listedOrder: 0, readThrough: 0 });
  const left = seen.place !== place && seen.listed;
  const readThrough = left ? seen.listedOrder : seen.readThrough;

  if (seen.place !== place) setSeen({ ...seen, place, readThrough });

  const reportListed = useCallback(() => {
    setSeen((latest) => ({ ...latest, listed: true, listedOrder: order }));

    return () => setSeen((latest) => ({ ...latest, listed: false }));
  }, [order]);

  return [answers.filter((answer) => answer.order > readThrough), reportListed];
}
