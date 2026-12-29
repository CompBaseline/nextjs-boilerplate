// 書き換えずに止めるべき状態の判定。入口（index.ts）はここが返した文を出し、1 件でもあれば
// exit 1 にする。
import type { EgressReport } from "./apply-check.js";
import { type Declaration, DECLARATION_FILE, orphanJobs, orphanKeys } from "./declaration.js";

/**
 * 宣言と workflow の食い違いのうち、apply でも直らないもの。
 *
 * @param report - 全 workflow を走査した結果
 * @param orphans - 対応する workflow が無い宣言のキー
 * @param unknownJobs - 対応する job が無い宣言（`<節> の <workflow>/<job>`）
 * @returns 人へ見せる文。空なら止める理由は無い
 *
 * @remarks
 * `changes` は含めません。あれは apply で直る食い違いで、check だけが落とします。
 */
export function failures(
  report: Pick<EgressReport, "malformed" | "missing" | "exposed">,
  orphans: readonly string[],
  unknownJobs: readonly string[],
): string[] {
  return [
    ...report.malformed.map(
      (at) => `❌ ${at}: bullfrog か job の形が想定と違うため書き換えられません。`,
    ),
    ...report.missing.map((job) => `❌ ${job}: bullfrog の step を持たない job です。`),
    ...report.exposed.map(
      (job) =>
        `❌ ${job}: bullfrog の step を最初に置き、if と continue-on-error を付けないでください。`,
    ),
    ...orphans.map((key) => `❌ ${DECLARATION_FILE}: ${key} に対応する workflow がありません。`),
    ...unknownJobs.map((key) => `❌ ${DECLARATION_FILE}: ${key} に合う job がありません。`),
  ];
}

/**
 * 書き込みを止める理由を、走査の結果と宣言の両方から集める。
 *
 * @param declaration - 許可する宛先の宣言
 * @param names - 存在する workflow の名前
 * @param report - 全 workflow を走査した結果
 * @returns 人へ見せる文。空なら書き込んでよい
 */
export function stopReasons(
  declaration: Declaration,
  names: readonly string[],
  report: Pick<EgressReport, "malformed" | "missing" | "exposed" | "jobs">,
): string[] {
  return failures(report, orphanKeys(declaration, names), orphanJobs(declaration, report.jobs));
}
