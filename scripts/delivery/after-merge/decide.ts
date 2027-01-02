// 読む順と、答えの組み立て。
import { errorMessage } from "../../lib/error-message.ts";
import type { FinishedJob } from "../../lib/finished-jobs.ts";
import { COMPARISONS, type Verdict, verdictFor } from "./comparisons.ts";
import { type Merge, originOf, type Push } from "./merge.ts";
import { type CiRun, trustedRun } from "./runs.ts";

/** 使う GitHub の操作。読むだけで、読めない答えは投げる。 */
export type Source = {
  readonly merge: (sha: string) => Promise<Merge>;
  /** その head の PR の番号。 */
  readonly headPulls: (branch: string, head: string) => Promise<readonly number[]>;
  /** head が base から遅れているコミットの数。 */
  readonly behind: (base: string, head: string) => Promise<number>;
  /** ブランチと head で絞った、PR の run。 */
  readonly runs: (branch: string, head: string) => Promise<readonly CiRun[]>;
  readonly jobs: (runId: number) => Promise<readonly FinishedJob[]>;
};

/** 検査の名前ごとの答え。 */
export type Decision = Readonly<Record<string, Verdict>>;

/**
 * merge の後に、検査ごとに走らせるかを答える。
 *
 * @param source - GitHub の操作
 * @param push - push されたコミットと、そのブランチ
 * @returns 検査ごとの答え。同じ木が通ったと確かめられなければ、どれも `run`
 */
export async function decide(source: Source, push: Push): Promise<Decision> {
  try {
    const jobs = await jobsOnSameTree(source, push);
    if (typeof jobs === "string") return runAll(jobs);

    return Object.fromEntries(COMPARISONS.map((each) => [each.name, verdictFor(jobs, each)]));
  } catch (error) {
    return runAll(errorMessage(error));
  }
}

/**
 * 同じ木を調べた run の job を読む。
 *
 * @param source - GitHub の操作
 * @param push - push されたコミットと、そのブランチ
 * @returns job の並び。同じ木を調べたと確かめられなければ、その理由
 * @throws GitHub の答えを読めないとき
 */
async function jobsOnSameTree(
  source: Source,
  push: Push,
): Promise<readonly FinishedJob[] | string> {
  const answer = originOf(await source.merge(push.sha), push);
  if (!answer.found) return answer.reason;

  const { origin } = answer;
  if ((await source.behind(origin.base, origin.head)) !== 0) {
    return "PR の head が、merge 前のブランチの先頭を含んでいません";
  }
  const pulls = await source.headPulls(origin.headBranch, origin.head);
  if (pulls.length !== 1 || pulls[0] !== origin.pull) {
    return "その head の PR を、1 つに決められません";
  }

  /**
   * 信じてよい run を、GitHub から読み直して選ぶ。
   *
   * @returns 選んだ run。選べなければ undefined
   */
  const read = async () => trustedRun(await source.runs(origin.headBranch, origin.head), origin);
  const chosen = await read();
  if (chosen === undefined) return "PR の head のいちばん新しい CI が、通ったと確かめられません";
  const jobs = await source.jobs(chosen.id);
  const after = await read();
  if (after?.id !== chosen.id || after.attempt !== chosen.attempt) {
    return "読んでいる間に、CI の実行が変わりました";
  }

  return jobs;
}

/**
 * どの検査も走らせる答えを作る。
 *
 * @param reason - 省けない理由
 * @returns 検査ごとの答え
 */
function runAll(reason: string): Decision {
  return Object.fromEntries(COMPARISONS.map(({ name }) => [name, { answer: "run", reason }]));
}
