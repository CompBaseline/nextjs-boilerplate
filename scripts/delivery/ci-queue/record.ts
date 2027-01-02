// CI を止めたときの記録の形と、いまの run との突き合わせ。
import { isUnfinished, type PullRequest, type Ref, type Run } from "../../lib/actions-runs.js";
import { UNTOUCHED_WORKFLOWS } from "./runs.js";

/** 止めた run と、止めたときの試行の番号。 */
type StoppedRun = Pick<Run, "attempt" | "id" | "workflow">;

/** 止めたときの記録。再開するのは、ここにある run だけ。 */
export type HoldRecord = {
  readonly pullRequest: number;
  readonly head: Ref;
  readonly base: Ref;
  readonly runs: readonly StoppedRun[];
};

/** 記録のファイルから読む項目。中身の形は、読む所で確かめる。 */
type Fields = {
  readonly [K in keyof HoldRecord | keyof Ref | keyof StoppedRun]?: unknown;
};

/**
 * 止めたときの記録を読む。
 *
 * @param source - 記録のファイルの中身
 * @param number - 記録があるはずの PR の番号
 * @returns 記録
 * @throws 形が違うとき。ほかの PR の記録のとき
 */
export function parseRecord(source: string, number: number): HoldRecord {
  const value: unknown = JSON.parse(source);
  if (!isHoldRecord(value) || value.pullRequest !== number) {
    throw new Error(`#${number} を止めた記録を読めません`);
  }

  return value;
}

/**
 * 記録した試行のまま、取り消されたか、まだ終わっていない run を選ぶ。
 *
 * @param runs - いまの head の run
 * @param record - 止めたときの記録
 * @returns 選んだ run
 */
export function stillStopped(runs: readonly Run[], record: HoldRecord): readonly Run[] {
  const attempts = new Map(record.runs.map((run) => [run.id, run.attempt]));

  return runs.filter(
    (run) =>
      attempts.get(run.id) === run.attempt &&
      !UNTOUCHED_WORKFLOWS.has(run.workflow) &&
      (run.state === "cancelled" || isUnfinished(run)),
  );
}

/**
 * 記録と食い違う run があるか。
 *
 * @param runs - いまの head の run
 * @param record - 止めたときの記録
 * @returns 記録にある run の workflow が違うか、試行の番号が記録より前なら true
 */
export function contradicts(runs: readonly Run[], record: HoldRecord): boolean {
  const recorded = new Map(record.runs.map((run) => [run.id, run]));

  return runs.some((run) => {
    const stopped = recorded.get(run.id);

    return (
      stopped !== undefined && (run.workflow !== stopped.workflow || run.attempt < stopped.attempt)
    );
  });
}

/**
 * 記録が、いまの PR に使えるか。
 *
 * @param record - 止めたときの記録
 * @param pull - いまの PR
 * @returns head と、base のブランチが同じなら true
 */
export function appliesTo(record: HoldRecord, pull: PullRequest): boolean {
  return sameRef(record.head, pull.head) && record.base.name === pull.base.name;
}

/**
 * 記録に run を足す。同じ run は、新しい試行の番号に置き換える。
 *
 * @param recorded - いまの記録の run
 * @param run - 足す run
 * @returns 足した後の run
 */
export function withStopped(
  recorded: readonly StoppedRun[],
  { id, workflow, attempt }: Run,
): readonly StoppedRun[] {
  return [...recorded.filter((run) => run.id !== id), { id, workflow, attempt }];
}

/**
 * ブランチの名前も先頭も同じか。
 *
 * @param a - 片方
 * @param b - もう片方
 * @returns 同じなら true
 */
export function sameRef(a: Ref, b: Ref): boolean {
  return a.name === b.name && a.sha === b.sha;
}

/**
 * 値が記録の形をしているか。
 *
 * @param value - 確かめる値
 * @returns 記録の形なら true
 */
function isHoldRecord(value: unknown): value is HoldRecord {
  return (
    isObject(value) &&
    typeof value.pullRequest === "number" &&
    isRef(value.head) &&
    isRef(value.base) &&
    Array.isArray(value.runs) &&
    value.runs.every(isStoppedRun)
  );
}

/**
 * 値が、止めた run の形をしているか。
 *
 * @param value - 確かめる値
 * @returns 形が合えば true
 */
function isStoppedRun(value: unknown): value is StoppedRun {
  return (
    isObject(value) &&
    typeof value.id === "number" &&
    typeof value.workflow === "string" &&
    typeof value.attempt === "number"
  );
}

/**
 * 値が、ブランチの名前と先頭の組か。
 *
 * @param value - 確かめる値
 * @returns 形が合えば true
 */
function isRef(value: unknown): value is Ref {
  return isObject(value) && typeof value.name === "string" && typeof value.sha === "string";
}

/**
 * 値が項目を持つか。
 *
 * @param value - 確かめる値
 * @returns 項目を持てば true
 */
function isObject(value: unknown): value is Fields {
  return value !== null && typeof value === "object";
}
