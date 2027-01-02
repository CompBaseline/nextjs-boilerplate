import { type CheckResult, findBroken, LABELS } from "./outcomes.js";

/** 本文の上限の字数。`upsert-pr-comment` が切り詰める長さより短く保つ。 */
const MAX_LENGTH = 40_000;

/**
 * PR のコメントに載せる本文を組み立てる。
 *
 * @remarks
 * 検査の記録は末尾を残します。何が違反だったかを、多くの道具は最後にまとめて書くためです。
 * 本文は囲みの中にそのまま出る前提で、Markdown の書式を使いません。
 *
 * @param results - 検査ごとの結論
 * @param readLog - 検査の id から記録を読む関数。無ければ空文字列
 * @returns 結論の一覧と、通っていない検査の記録の末尾
 */
export function formatReport(
  results: readonly CheckResult[],
  readLog: (id: string) => string,
): string {
  const list = results.map(({ id, verdict }) => `${LABELS[verdict]}: ${id}`).join("\n");
  const broken = findBroken(results);
  const share = Math.floor((MAX_LENGTH - list.length) / Math.max(1, broken.length));

  return [
    list,
    ...broken.map(({ id }) => {
      const heading = `\n\n===== ${id} =====\n`;
      return (
        heading +
        readLog(id)
          .trim()
          .slice(-(share - heading.length))
      );
    }),
    "\n",
  ].join("");
}
