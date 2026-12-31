"use client";

import { createContext, type ReactNode, use, useMemo } from "react";

import { type DepartedResults, useDepartedResults } from "../../use-departed-results";

const ShipmentResultsContext = createContext<DepartedResults | null>(null);

/** `ShipmentResults` の props。 */
export type ShipmentResultsProps = {
  /** 一覧本体。 */
  children: ReactNode;
};

/**
 * 発送の結果を、一覧の取り直しより外で持つ。
 *
 * @param props - {@link ShipmentResultsProps} を参照。
 */
export function ShipmentResults({ children }: ShipmentResultsProps) {
  const { generationOf, latest, record, reportListed } = useDepartedResults();
  const results = useMemo(
    () => ({ generationOf, latest, record, reportListed }),
    [generationOf, latest, record, reportListed],
  );

  return <ShipmentResultsContext value={results}>{children}</ShipmentResultsContext>;
}

/**
 * 一覧の外で持つ発送の結果を読む。
 *
 * @returns 届いた結果と、一覧と結果を知らせる操作
 * @throws {@link ShipmentResults} の外で呼ばれたとき
 */
export function useShipmentResults(): DepartedResults {
  const results = use(ShipmentResultsContext);

  if (results === null) throw new Error("ShipmentResults の内側で使ってください");

  return results;
}
