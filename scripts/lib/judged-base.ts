// CI の実行が、どの base と合わせた木を調べたかの残し方と読み方。
import { type FinishedJob, ranThrough } from "./finished-jobs.ts";

/** 重い検査の前に必ず走る `ci.yaml` の job。外から読む答えを、step の名前に残す。 */
export const SCOPING_JOB = "static";

/**
 * どの base と合わせた木を調べたかを残す step の名前。
 *
 * @remarks
 * 終わった実行がどの base に対するものかは、この名前にしか残らない。
 *
 * @param base - PR の base の SHA
 * @returns step の名前
 */
export function baseMark(base: string): string {
  return `Judged against ${base}`;
}

/**
 * CI の実行が、その base と合わせた木を調べたか。
 *
 * @remarks
 * 印には、チェックアウトした合成コミットの第 1 親と照合した SHA が入る。
 *
 * @param jobs - 実行の job
 * @param base - PR の base の SHA
 * @returns その base の印を残した step が成功していれば true
 */
export function isJudgedAgainst(jobs: readonly FinishedJob[], base: string): boolean {
  return ranThrough(jobs, {
    verdict: SCOPING_JOB,
    machines: [SCOPING_JOB],
    steps: [baseMark(base)],
  });
}

/**
 * CI が検査した合成コミットを、成功した記録から読む。
 * @param jobs - 実行の job
 * @returns 合成コミットの SHA。記録が無いか、一意に読めなければ undefined
 */
export function judgedMerge(jobs: readonly FinishedJob[]): string | undefined {
  const scopes = jobs.filter(({ name }) => name === SCOPING_JOB);
  const [scope] = scopes;
  if (scopes.length !== 1 || !scope?.succeeded) return undefined;

  const markers = scope.steps.filter(({ name }) => name.startsWith("Judged merge "));
  const [marker] = markers;
  if (markers.length !== 1 || !marker?.succeeded) return undefined;

  return /^Judged merge ([a-f0-9]{40})$/.exec(marker.name)?.[1];
}
