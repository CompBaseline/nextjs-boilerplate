"use client";

import { useCallback, useState } from "react";

import type { CampaignId } from "@/model/campaign/campaign";
import { newIdempotencyKey, settlesSubmission } from "@/model/idempotency-key";

import type { RowActionAnswer } from "../../use-row-action-state";
import { SUSPEND_CONFLICT, type SuspendCampaignState } from "./form-state";

/**
 * 停止する行ごとに、試みの冪等キーを渡す。
 *
 * @remarks
 * 結果が定まらない失敗の後に同じ行を選び直すと、同じキーを返します。応答が試みを確定させたら
 * （`settlesSubmission`）、その結果が答えた行のキーを手放します。
 *
 * 同じ行の停止はいつも同じ内容なので、実行されなかっただけの拒否では、キーを手放しません。
 *
 * 続けて送った結果はまとめて届くことがあるので、前に見た後に届いた結果をすべて見ます。
 *
 * @param answers - 届いた結果と、それが答えた行。新しい順
 * @returns 行の識別子から、その行の試みのキーを返す関数
 */
export function useSuspendAttempts(
  answers: readonly [
    RowActionAnswer<SuspendCampaignState>,
    ...RowActionAnswer<SuspendCampaignState>[],
  ],
): (id: CampaignId) => string {
  const [keys, setKeys] = useState<ReadonlyMap<string, string>>(() => new Map());
  const { order } = answers[0];
  const [seenOrder, setSeenOrder] = useState(order);
  let current = keys;

  if (seenOrder !== order) {
    setSeenOrder(order);

    const settledRows = new Set(
      answers
        .filter(
          (answer) =>
            answer.order > seenOrder && settlesSubmission(answer.result, SUSPEND_CONFLICT, true),
        )
        .map((answer) => answer.row),
    );

    current = new Map([...keys].filter(([row]) => !settledRows.has(row)));
    setKeys(current);
  }

  return useCallback(
    (id: CampaignId) => {
      const key = current.get(id) ?? newIdempotencyKey();

      setKeys((latest) => new Map(latest).set(id, key));

      return key;
    },
    [current],
  );
}
