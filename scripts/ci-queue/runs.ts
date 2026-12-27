// 止める・再開するときだけに使う、run と API の見方。run そのものの読み方は
// [actions-runs.ts](../lib/actions-runs.ts) が持つ。
import { count, type Job, type Run, unreadable } from "../lib/actions-runs.js";

const REMAINING = /^x-ratelimit-remaining: *(\d+)$/i;

/**
 * 取り消しても、runner の順番を待って動く job。workflow のパスから job の名前への表。
 *
 * @remarks
 * workflow との一致は [ci-queue.gate.test.ts](../ci-queue.gate.test.ts) が見る。
 */
export const LINGERING_JOBS: ReadonlyMap<string, string> = new Map([
  [".github/workflows/test.yaml", "test"],
  [".github/workflows/vrt.yaml", "vrt-comment"],
  [".github/workflows/e2e.yaml", "e2e-comment"],
  [".github/workflows/a11y.yaml", "a11y-comment"],
  [".github/workflows/sonarcloud.yaml", "sonarcloud-report"],
  // boilerplate-only:replace-begin
  // boilerplate-only:replace-with
  // =   [".github/workflows/ci.yaml", "ci-gate"],
  // boilerplate-only:replace-end
]);

/**
 * 止めも再開もしない workflow。
 *
 * @remarks
 * PR をまたいで共有する group に入り、再実行が、待っている配信を押し出すおそれがある。
 */
export const UNTOUCHED_WORKFLOWS: ReadonlySet<string> = new Set([
  ".github/workflows/deploy-docs.yaml",
]);

/**
 * API の残りの回数を読む。
 *
 * @remarks
 * GitHub は、同じ枠を 2 つの別の数で答えることがある。次の要求がどちらで数えられるか決まらないので、
 * 渡した答えのうち、いちばん少ない回数を使う。
 *
 * @param answers - 応答ヘッダーを含む答え
 * @returns REST API を、この 1 時間にあと何回呼べるか
 * @throws 回数を読めない答えが 1 つでもあるとき。答えが無いとき
 */
export function readRemainingCalls(answers: readonly string[]): number {
  return count(Math.min(...answers.map(remainingIn)));
}

/**
 * 答え 1 つの応答ヘッダーから、残りの回数を読む。
 *
 * @param answer - 応答ヘッダーを含む答え
 * @returns 残りの回数
 * @throws ヘッダーの終わりか回数が無いとき。回数が数えられる大きさを超えるとき
 */
function remainingIn(answer: string): number {
  const lines = answer.split(/\r?\n/);
  const end = lines.indexOf("");
  if (end === -1) throw unreadable("応答ヘッダーの終わりがありません");
  const remaining = lines.slice(0, end).flatMap((line) => REMAINING.exec(line)?.[1] ?? [])[0];
  if (remaining === undefined) throw unreadable("API の残りの回数がありません");

  return count(Number(remaining));
}

/**
 * 取り消しの後も残る job だけが、終わらずに残っているか。
 *
 * @remarks
 * 終わっていない job が一覧に無いときは false。次の job がまだ一覧に出ていないだけのことがある。
 *
 * @param run - 見る run
 * @param jobs - その run の job
 * @returns 残る job だけなら true
 */
export function lingers(run: Run, jobs: readonly Job[]): boolean {
  const unfinished = jobs.filter((job) => !job.finished);

  return (
    unfinished.length > 0 &&
    unfinished.every((job) => job.name === LINGERING_JOBS.get(run.workflow))
  );
}
