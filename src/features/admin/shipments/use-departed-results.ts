"use client";

import { useCallback, useReducer } from "react";

import type { ShipmentState } from "./form-state";

/** 便に最後に届いた発送の結果。 */
export type LatestResult = {
  /** 便の購入者。 */
  readonly userId: string;
  readonly result: ShipmentState;
};

/** 一覧に並んでいる便と、便ごとに最後に届いた結果。 */
type DepartedResultsState = {
  readonly present: readonly string[];
  /** 購入者ごとの便の世代。一覧に無かった便が並ぶたびに進む。 */
  readonly generations: ReadonlyMap<string, number>;
  /** 新しい順。1 つの便に 1 つ。 */
  readonly latest: readonly LatestResult[];
};

/** 一覧が並べた便か、届いた結果。 */
type DepartedResultsEvent =
  | { readonly type: "listed"; readonly userIds: readonly string[] }
  | (LatestResult & { readonly type: "arrived"; readonly generation: number });

/** 便の結果を、一覧の取り直しより外で持つための値と操作。 */
export type DepartedResults = {
  /** 便ごとに最後に届いた結果。新しい順。 */
  readonly latest: readonly LatestResult[];
  /** いま一覧に並んでいる便を知らせる。戻った便の、消える前の結果を捨てる。 */
  readonly reportListed: (userIds: readonly string[]) => void;
  /** 便の、いまの世代を読む。 */
  readonly generationOf: (userId: string) => number;
  /** 届いた結果を控える。送ったときから世代が進んでいれば、控えない。 */
  readonly record: (userId: string, generation: number, result: ShipmentState) => void;
};

const NOTHING_LISTED: DepartedResultsState = {
  present: [],
  generations: new Map(),
  latest: [],
};

/**
 * 一覧が並べた便か、届いた結果を反映する。
 *
 * @param state - いまの状態
 * @param event - 一覧が並べた便か、届いた結果
 * @returns 反映した状態。変わらなければ `state` のまま
 */
function reduceDepartedResults(
  state: DepartedResultsState,
  event: DepartedResultsEvent,
): DepartedResultsState {
  if (event.type === "arrived") {
    const { generation, result, userId } = event;

    if (generation !== (state.generations.get(userId) ?? 0)) return state;

    return {
      ...state,
      latest: [{ userId, result }, ...state.latest.filter((other) => other.userId !== userId)],
    };
  }

  const { userIds } = event;
  const returned = userIds.filter((userId) => !state.present.includes(userId));

  if (returned.length === 0 && userIds.length === state.present.length) return state;

  const generations = new Map(state.generations);
  for (const userId of returned) generations.set(userId, (generations.get(userId) ?? 0) + 1);

  return {
    present: userIds,
    generations,
    latest: state.latest.filter(({ userId }) => !returned.includes(userId)),
  };
}

/**
 * 便ごとに最後に届いた結果を、便が一覧から消えた後も持つ。
 *
 * @remarks
 * 消える前の便から送った結果は、便が一覧に戻った後に届いても控えません。注文は、戻った便で
 * 見えるためです。
 *
 * @returns 届いた結果と、一覧と結果を知らせる操作
 */
export function useDepartedResults(): DepartedResults {
  const [{ generations, latest }, dispatch] = useReducer(reduceDepartedResults, NOTHING_LISTED);
  const reportListed = useCallback(
    (userIds: readonly string[]) => dispatch({ type: "listed", userIds }),
    [],
  );
  const record = useCallback(
    (userId: string, generation: number, result: ShipmentState) =>
      dispatch({ type: "arrived", userId, generation, result }),
    [],
  );
  const generationOf = useCallback((userId: string) => generations.get(userId) ?? 0, [generations]);

  return { latest, reportListed, generationOf, record };
}
