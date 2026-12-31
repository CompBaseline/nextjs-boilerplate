// PR の検査が、実際に比べて通ったかを job と step から答える。
import { list, listed, record, text } from "../lib/actions-runs.ts";

const SUCCESS = "success";

/** 走らせるか、省くか。 */
export type Answer = "run" | "skip";

/** 検査 1 つへの答え。 */
export type Verdict = { readonly answer: Answer; readonly reason: string };

/** merge の後に、もう一度走らせるかを決める検査。 */
export type Comparison = {
  /** 答えの名前。`after-merge.yaml` が job の出力として読む。 */
  readonly name: string;
  /** 検査の結論を出す job。 */
  readonly verdict: string;
  /** 比べる job の全部。 */
  readonly comparing: readonly string[];
  /** 比べたときだけ成功する step。結果が合ったかは、job の成功と合わせて読む。 */
  readonly step: string;
};

/** `ci.yaml` の中で、PR の木を比べる検査。 */
export const COMPARISONS: readonly Comparison[] = [
  {
    name: "e2e",
    verdict: "e2e / e2e",
    comparing: ["e2e / e2e"],
    step: "Build the app, start it and drive it",
  },
  {
    name: "vrt",
    verdict: "vrt / vrt",
    comparing: [1, 2, 3, 4].map((shard) => `vrt / vrt-shard (${shard})`),
    step: "Record that these stories were compared",
  },
];

/** 成功したかまで読んだ、job か step。 */
export type Finished = { readonly name: string; readonly succeeded: boolean };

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
 * 検査を走らせるか、省くかを答える。
 *
 * @remarks
 * 入力が前と同じなら、VRT の job は比べずに成功する。job の結論だけでは区別できないので、比べた
 * step まで見る。
 *
 * @param jobs - PR の head を調べた run の job
 * @param comparison - 答える検査
 * @returns 全部の台が比べて通っていれば `skip`
 */
export function verdictFor(jobs: readonly FinishedJob[], comparison: Comparison): Verdict {
  if (only(jobs, comparison.verdict)?.succeeded !== true) {
    return { answer: "run", reason: "PR の検査が成功していません" };
  }

  const compared = comparison.comparing.every((name) => {
    const machine = only(jobs, name);

    return machine?.succeeded === true && only(machine.steps, comparison.step)?.succeeded === true;
  });
  if (!compared) {
    return { answer: "run", reason: "PR の検査が、全部を比べて通したと確かめられません" };
  }

  return { answer: "skip", reason: "同じ木を、PR の検査が比べて通しています" };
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
