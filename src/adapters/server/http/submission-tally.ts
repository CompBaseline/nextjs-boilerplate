import type { SubmissionConclusion } from "@/model/open-submission";

import type { AttemptReport } from "./request";

/** 送信 1 回ぶんの試行を数え、結論を出す。 */
export type SubmissionTally = {
  /** 書き込みの関数へ渡し、試行ごとに分かったことを受け取る。 */
  readonly onAttempt: (report: AttemptReport) => void;
  /** ここまでの試行から言えること。読むたびに、その時点の答えになる。 */
  readonly conclusion: SubmissionConclusion;
};

/**
 * 送信 1 回ぶんの集計を作る。
 *
 * @remarks
 * 1 回の送信につき 1 つ作ります。使い回すと、前の送信の試行まで数えます。
 *
 * 結論は、成立した試行が 1 つでもあれば `completed`、送った試行が無ければ `unsent`、送った試行の
 * すべてが断られていれば `refused` です。残りは `open` で、断られたと言い切れない試行が 1 つでも
 * あればこれになります。**最後の試行が断られていても、`open` になりえます。** 投げられたエラーの
 * 分類は最後の応答から決まることがあるため、分類で分岐する前に読みます。
 *
 * @returns 何も送っていない集計
 */
export function createSubmissionTally(): SubmissionTally {
  const counts: Record<AttemptReport, number> = { sent: 0, refused: 0, completed: 0 };

  return {
    onAttempt: (report) => {
      counts[report] += 1;
    },
    get conclusion() {
      if (counts.completed > 0) return "completed";
      if (counts.sent === 0) return "unsent";

      return counts.sent === counts.refused ? "refused" : "open";
    },
  };
}
