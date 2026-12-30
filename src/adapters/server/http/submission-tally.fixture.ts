import type { AttemptObserver, AttemptReport } from "./request";
import { createSubmissionTally } from "./submission-tally";

/** 要求の行方を使わない呼び出しに渡す。受け取った行方は、どこからも読まれない。 */
export const ignoreAttempts: AttemptObserver = createSubmissionTally().onAttempt;

/**
 * 書き込みの関数の代わりを作る。最後の引数へ、要求の行方を伝える。
 *
 * @typeParam T - 成功したときに返す値
 * @param outcome - 返す値。`Error` なら投げる
 * @param reports - 伝える行方
 * @returns 書き込みの関数の代わり
 */
export function attempting(
  outcome: Error,
  ...reports: readonly AttemptReport[]
): (...received: readonly unknown[]) => Promise<never>;
/** @inheritdoc */
export function attempting<T>(
  outcome: T,
  ...reports: readonly AttemptReport[]
): (...received: readonly unknown[]) => Promise<T>;
/** @inheritdoc */
export function attempting(outcome: unknown, ...reports: readonly AttemptReport[]) {
  return (...received: readonly unknown[]): Promise<unknown> => {
    const observe = received.at(-1);
    if (typeof observe === "function") for (const report of reports) observe(report);

    return outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome);
  };
}
