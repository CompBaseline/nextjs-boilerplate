import { once } from "node:events";
import { constants } from "node:os";

import { mockServer } from "../../mocks/node";
import { startMockApi } from "../../mocks/serve";
import { assertPortFree, LOOPBACK } from "../lib/free-port";

/**
 * 取得先の URL から、待ち受けるポートを読む。既定のポートは URL に現れないので補う。
 *
 * @param baseUrl - 取得先の URL
 * @returns ポート番号。省略されていれば https は 443、それ以外は 80
 * @throws URL として読めないとき
 */
export function portOf(baseUrl: string): number {
  const parsed = new URL(baseUrl);

  if (parsed.port !== "") {
    return Number(parsed.port);
  }

  return parsed.protocol === "https:" ? 443 : 80;
}

/**
 * この build が取得先を自分で立てるべきか。
 *
 * @remarks
 * 立てるのは mock のときだけです。live は実物の取得先を指しているので、そこへ割り込むと、
 * 実物へ繋がっているつもりの build が生成ハンドラの応答で固まります。
 *
 * @param mode - 取得先の切り替えの値
 * @returns `mock` なら true
 */
export function servesMockApi(mode: string | undefined): boolean {
  return mode === "mock";
}

/**
 * モックの取得先を立て、待ち受けを始めるまで待つ。
 *
 * @param baseUrl - 取得先の URL
 * @returns 待ち受けている HTTP サーバー
 * @throws ポートが塞がっているとき。待ち受けを始められないとき
 */
export async function openMockApi(baseUrl: string): Promise<ReturnType<typeof startMockApi>> {
  const port = portOf(baseUrl);

  await assertPortFree(port, "APP_API_BASE_URL の URL");
  // 素通しにすると、掴まれなかった要求がこの口自身へ向き直って輪になる。
  mockServer.listen({ onUnhandledRequest: "error" });

  const server = startMockApi(port, LOOPBACK[0]);

  await once(server, "listening");

  return server;
}

/**
 * 子プロセスの終わり方から、このラッパーが返す終了コードを決める。
 *
 * @remarks
 * シグナルで止まった build については、シェルの慣習に従い 128 にシグナル番号を足します。
 * 呼び出し側は終了コードから、どのシグナルで止まったかを確認できます。
 *
 * @param code - 子プロセスの終了コード。シグナルで止まったときは `null`。
 * @param signal - 子プロセスを止めたシグナル。自分で終わったときは `null`。
 * @returns ラッパーが返す終了コード。
 */
export function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }

  const signalNumber = signal === null ? undefined : constants.signals[signal];
  return signalNumber === undefined ? 1 : 128 + signalNumber;
}
