"use client";

import { useActionState } from "react";

import { useViewerRecheck } from "@/components/personal-content";
import { type ActionState, isRefusedForViewer } from "@/model/action-state";
import {
  type ConflictMeaning,
  leavesOutcomeOpen,
  settlesSubmission,
} from "@/model/idempotency-key";

/** 行に対する操作の結果と、それが答えた行。 */
export type RowActionAnswer<S> = {
  /** 結果が答えた行の識別子。まだ何も送っていなければ null。 */
  readonly row: string | null;
  /** 操作が返した結果。 */
  readonly result: S;
  /** 結果が答えた行に、成立したか分からない送信が残っているか。 */
  readonly outcomeOpen: boolean;
  /** 送った form が載せていた行の呼び名。載せていなければ null。 */
  readonly label: string | null;
  /** 届いた順の番号。まだ何も送っていなければ 0。 */
  readonly order: number;
  /**
   * 結果が答えた行で、それまでの送信の成否をすべて定めた、最後の結果の番号。無ければ 0。
   *
   * @remarks
   * 同じ行の次の結果と入れ替わった結果も、ここには残ります。
   */
  readonly settledOrder: number;
};

/** 行の識別子の読み方と、競合の読み方。 */
export type RowActionReading = {
  /** 送る form のうち、行の識別子を載せる field の名前。 */
  readonly row: string;
  /** 送る form のうち、行の呼び名を載せる field の名前。 */
  readonly label?: string;
  /** エンドポイントが競合を何に充てているか。既定は状態の衝突。 */
  readonly conflict?: ConflictMeaning;
};

/** 届いた結果と、成立したか分からない送信が残っている行。 */
type RowActionState<S> = {
  readonly answers: readonly [RowActionAnswer<S>, ...RowActionAnswer<S>[]];
  readonly openRows: ReadonlySet<string>;
};

/**
 * 行に対する操作を送り、結果をそれが答えた行とともに持つ。
 *
 * @remarks
 * **結果は、送った form が載せていた行の識別子を連れて返ります。** 送信中に確認を閉じて別の行を
 * 開けるため、届いた結果がいま開いている行のものとは限りません。送った順の記録で対応づけると、
 * React が結果をまとめて描いたときにずれます。
 *
 * **行ごとに、最後に届いた結果を残します。** 同じ行の次の結果が届いたら入れ替えます。どの行に
 * 答えたか分からない結果は、次の結果が届いたら残しません。
 *
 * 成立したか分からない送信が残る行も、結果を受けるたびにここで数えます。描かれた結果から数えると、
 * まとめて描かれた途中の結果を見落とします。
 *
 * ログインの理由で断られた結果を受けるたびに、囲んでいる区画に、いまの人を確かめさせます。これも、描かれた
 * 結果からは決めません。
 *
 * 操作そのものの契約は変えません。行の識別子は送った form から読みます。
 *
 * @typeParam S - 操作が返す結果の型
 * @param action - 行に対する操作
 * @param initial - まだ何も送っていないときの結果
 * @param reading - 送る form と競合の読み方
 * @returns 届いた結果（新しい順。先頭が最新）、送信の口
 */
export function useRowActionState<S extends ActionState<unknown>>(
  action: (state: S, formData: FormData) => Promise<S>,
  initial: S,
  { conflict = "state-conflict", label: labelField, row: rowField }: RowActionReading,
): [RowActionState<S>["answers"], (formData: FormData) => void] {
  const recheckViewer = useViewerRecheck();
  const [{ answers }, dispatch] = useActionState<RowActionState<S>, FormData>(
    async (previous, formData) => {
      const row = readText(formData, rowField);
      const [latest] = previous.answers;
      const result = await action(latest.result, formData);
      if (isRefusedForViewer(result)) recheckViewer();
      const openRows = new Set(previous.openRows);
      const order = latest.order + 1;
      const settledBefore =
        previous.answers.find((answer) => answer.row === row)?.settledOrder ?? 0;

      if (row !== null) {
        const resent = openRows.has(row);

        if (settlesSubmission(result, conflict, resent)) openRows.delete(row);
        else if (leavesOutcomeOpen(result, conflict, resent)) openRows.add(row);
      }

      return {
        answers: [
          {
            row,
            result,
            outcomeOpen: row !== null && openRows.has(row),
            label: labelField === undefined ? null : readText(formData, labelField),
            order,
            settledOrder: settlesSubmission(result, conflict, true) ? order : settledBefore,
          },
          ...previous.answers.filter((answer) => answer.row !== null && answer.row !== row),
        ],
        openRows,
      };
    },
    {
      answers: [
        {
          row: null,
          result: initial,
          outcomeOpen: false,
          label: null,
          order: 0,
          settledOrder: 0,
        },
      ],
      openRows: new Set(),
    },
  );

  return [answers, dispatch];
}

/**
 * form の field を文字列として読む。
 *
 * @param formData - 送られた form
 * @param field - field の名前
 * @returns 値。無いか、文字列でなければ null
 */
function readText(formData: FormData, field: string): string | null {
  const value = formData.get(field);

  return typeof value === "string" ? value : null;
}
