// run の job と step から、検査が実際に走って通ったかを読む。
import { list, listed, record, text } from "./actions-runs.ts";

const SUCCESS = "success";

/** 実際に走ったことを確かめる検査。 */
export type Machines = {
  /** 検査の結論を出す job。 */
  readonly verdict: string;
  /** 検査する job の全部。 */
  readonly machines: readonly string[];
  /** 検査が動いたときだけ成功する step の全部。{@link Machines.machines} のどれにも 1 つずつある。 */
  readonly steps: readonly string[];
};

/** 成功したかまで読んだ、job か step。 */
type Finished = { readonly name: string; readonly succeeded: boolean };

/** 結論まで読んだ job。 */
export type FinishedJob = Finished & { readonly steps: readonly Finished[] };

/**
 * run の job と、その step を読む。
 *
 * @param pages - 最新の試行の job の一覧。すべてのページ
 * @returns job の並び
 * @throws 件数が合わないとき。名前か step の一覧を読めないとき
 */
export function readFinishedJobs(pages: readonly unknown[]): readonly FinishedJob[] {
  return listed(pages, "jobs").map((job) => ({
    ...finished(job),
    steps: list(record(job).steps).map(finished),
  }));
}

/**
 * 検査が、全部の台で実際に走って通ったかを答える。
 *
 * @remarks
 * 検査せずに成功する job があるので、job の結論だけでなく step まで見る。
 *
 * @param jobs - run の job
 * @param check - 確かめる検査
 * @returns 結論を出す job と、全部の台の job と step が成功していれば true
 */
export function ranThrough(jobs: readonly FinishedJob[], check: Machines): boolean {
  return (
    only(jobs, check.verdict)?.succeeded === true &&
    check.machines.every((name) => {
      const machine = only(jobs, name);

      return (
        machine?.succeeded === true &&
        check.steps.every((step) => only(machine.steps, step)?.succeeded === true)
      );
    })
  );
}

/**
 * 名前と、成功したかを読む。
 *
 * @param value - job か step
 * @returns 名前と、成功して終わったか。`neutral` や知らない結論は、成功に数えない
 * @throws 名前を読めないとき
 */
function finished(value: unknown): Finished {
  const { conclusion, name, status } = record(value);

  return { name: text(name), succeeded: status === "completed" && conclusion === SUCCESS };
}

/**
 * その名前の物が 1 つだけあれば返す。
 *
 * @param items - job か step の並び
 * @param name - 探す名前
 * @returns 見つけた物。無いときと、2 つ以上あるときは undefined
 */
function only<T extends Finished>(items: readonly T[], name: string): T | undefined {
  const [found, ...others] = items.filter((item) => item.name === name);

  return others.length === 0 ? found : undefined;
}
