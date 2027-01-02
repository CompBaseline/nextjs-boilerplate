// PR の検査が、実際に比べて通ったかを job と step から答える。
import { type FinishedJob, type Machines, ranThrough } from "../../lib/finished-jobs.ts";

/** 走らせるか、省くか。 */
type Answer = "run" | "skip";

/** 検査 1 つへの答え。 */
export type Verdict = { readonly answer: Answer; readonly reason: string };

/** merge の後に、もう一度走らせるかを決める検査。 */
export type Comparison = Machines & {
  /** 答えの名前。`after-merge.yaml` が job の出力として読む。 */
  readonly name: string;
};

/** `ci.yaml` の中で、PR の木を比べる検査。 */
export const COMPARISONS: readonly Comparison[] = [
  {
    name: "e2e",
    verdict: "e2e / e2e",
    machines: ["e2e / e2e"],
    steps: ["Report the E2E verdict"],
  },
  {
    name: "vrt",
    verdict: "vrt / vrt",
    machines: [1, 2, 3, 4].map((shard) => `vrt / vrt-shard (${shard})`),
    steps: ["Record that these stories were compared"],
  },
];

/**
 * 検査を走らせるか、省くかを答える。
 *
 * @remarks
 * 入力が前と同じなら、VRT の job は比べずに成功する。
 *
 * @param jobs - PR の head を調べた run の job
 * @param comparison - 答える検査
 * @returns 全部の台が比べて通っていれば `skip`
 */
export function verdictFor(jobs: readonly FinishedJob[], comparison: Comparison): Verdict {
  return ranThrough(jobs, comparison)
    ? { answer: "skip", reason: "同じ木を、PR の検査が比べて通しています" }
    : { answer: "run", reason: "PR の検査が、全部を比べて通したと確かめられません" };
}
