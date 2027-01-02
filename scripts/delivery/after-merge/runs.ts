// PR の head を調べた CI の run を選ぶ。
import { listed, type Run, readBranchRuns, record } from "../../lib/actions-runs.ts";
import type { Origin } from "./merge.ts";

/** PR の木を比べる検査を呼ぶ workflow。 */
export const CI_WORKFLOW = ".github/workflows/ci.yaml";

/** 成功したかまで読んだ run。 */
export type CiRun = Run & {
  /** 成功して終わったか。`neutral` は数えない。 */
  readonly succeeded: boolean;
};

/**
 * ブランチの run を読む。
 *
 * @param pages - run の一覧。すべてのページ
 * @param branch - 頼んだブランチ
 * @returns run の並び
 * @throws 一覧が欠けているとき。頼んでいない run があるとき。読めない項目があるとき
 */
export function readCiRuns(pages: readonly unknown[], branch: string): readonly CiRun[] {
  const succeeded = new Set(
    listed(pages, "workflow_runs")
      .map(record)
      .filter(({ conclusion, status }) => status === "completed" && conclusion === "success")
      .map(({ id }) => id),
  );

  return readBranchRuns(pages, branch).map((run) => ({ ...run, succeeded: succeeded.has(run.id) }));
}

/**
 * PR の head を調べた CI のうち、いちばん新しい run を、信じてよければ返す。
 *
 * @remarks
 * 信じられないときも、前の run へさかのぼらない。
 *
 * @param runs - ブランチの run
 * @param origin - 選んだ PR
 * @returns 選んだ run。成功していないとき、別の PR の run のとき、1 つに決められないときは undefined
 */
export function trustedRun(runs: readonly CiRun[], origin: Origin): CiRun | undefined {
  const own = runs.filter(({ head, workflow }) => head === origin.head && workflow === CI_WORKFLOW);
  const [newest, ...tied] = own.filter(({ createdAt }) =>
    own.every((other) => other.createdAt <= createdAt),
  );
  if (newest === undefined || tied.length > 0) return undefined;

  // merge した後の run には、PR の番号が残らないことが多い。
  return newest.succeeded && newest.pullRequests.every((number) => number === origin.pull)
    ? newest
    : undefined;
}
