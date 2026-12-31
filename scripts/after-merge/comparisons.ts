// PR の検査が、実際に比べて通ったかを job と step から答える。
import { list, listed, record, runState, text } from "../lib/actions-runs.ts";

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
  /** 比べる job の名前の始まり。 */
  readonly comparing: string;
  /** 比べて通ったときだけ成功する step。 */
  readonly step: string;
};

/** `ci.yaml` の中で、PR の木を比べる検査。 */
export const COMPARISONS: readonly Comparison[] = [
  {
    name: "e2e",
    verdict: "e2e / e2e",
    comparing: "e2e / e2e",
    step: "Build the app, start it and drive it",
  },
  {
    name: "vrt",
    verdict: "vrt / vrt",
    comparing: "vrt / vrt-shard (",
    step: "Record that these stories were compared",
  },
];

/** 結論まで読んだ job。 */
export type FinishedJob = {
  readonly name: string;
  readonly passed: boolean;
  /** 成功した step の名前。 */
  readonly passedSteps: readonly string[];
};

/**
 * run の job と、成功した step を読む。
 *
 * @param pages - 最新の試行の job の一覧。すべてのページ
 * @returns job の並び
 * @throws 件数が合わないとき。知らない状態や結論があるとき
 */
export function readFinishedJobs(pages: readonly unknown[]): readonly FinishedJob[] {
  return listed(pages, "jobs").map((value) => {
    const job = record(value);

    return {
      name: text(job.name),
      passed: runState(job) === "passed",
      passedSteps: list(job.steps)
        .map(record)
        .filter(({ conclusion }) => conclusion === SUCCESS)
        .map(({ name }) => text(name)),
    };
  });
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
  const verdicts = jobs.filter(({ name }) => name === comparison.verdict);
  if (verdicts.length !== 1 || !verdicts.every(({ passed }) => passed)) {
    return { answer: "run", reason: "PR の検査が成功していません" };
  }

  const machines = jobs.filter(({ name }) => name.startsWith(comparison.comparing));
  const compared = machines.filter(
    ({ passed, passedSteps }) => passed && passedSteps.includes(comparison.step),
  );
  if (machines.length === 0 || compared.length !== machines.length) {
    return { answer: "run", reason: "PR の検査が、比べずに終わっています" };
  }

  return { answer: "skip", reason: "同じ木を、PR の検査が比べて通しています" };
}
