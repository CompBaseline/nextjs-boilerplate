// 読む順と、答えの組み立て。
import { currentRuns, type Run } from "../lib/actions-runs.ts";
import { errorMessage } from "../lib/error-message.ts";
import { COMPARISONS, type FinishedJob, type Verdict, verdictFor } from "./comparisons.ts";
import { type Merge, type Origin, originOf, type Push } from "./merge.ts";

/** PR の木を比べる検査を呼ぶ workflow。 */
export const CI_WORKFLOW = ".github/workflows/ci.yaml";

/** 使う GitHub の操作。読むだけで、読めない答えは投げる。 */
export type Source = {
  readonly merge: (sha: string) => Promise<Merge>;
  /** 同じブランチから作った PR ごとの head。 */
  readonly siblingHeads: (branch: string) => Promise<readonly string[]>;
  /** head が base から遅れているコミットの数。 */
  readonly behind: (base: string, head: string) => Promise<number>;
  /** ブランチと head で絞った、PR の run。 */
  readonly runs: (branch: string, head: string) => Promise<readonly Run[]>;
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
  if (!(await isOnlyPull(source, origin))) return "同じ head の PR が、ほかにもあります";

  const runs = (await source.runs(origin.headBranch, origin.head)).filter(
    ({ head }) => head === origin.head,
  );
  const latest = currentRuns(runs).find(({ workflow }) => workflow === CI_WORKFLOW);
  if (latest === undefined) return "PR の head を調べた CI がありません";

  return source.jobs(latest.id);
}

/**
 * その head の PR が 1 つだけかを確かめる。
 *
 * @remarks
 * merge した後の run には、どの PR のものかが残らない。同じブランチの同じ head から 2 つの PR を作ると、
 * 別の base で調べた run と区別できない。
 *
 * @param source - GitHub の操作
 * @param origin - 選んだ PR
 * @returns 1 つだけなら true
 */
async function isOnlyPull(source: Source, { head, headBranch }: Origin): Promise<boolean> {
  const heads = await source.siblingHeads(headBranch);

  return heads.filter((each) => each === head).length === 1;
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
