import { assertHostSpelling } from "./access.js";

/** 起動のときに渡された値。 */
export type StartOptions = {
  readonly port: number;
  readonly host: string;
  /** はじめに開く PR の番号。渡されなければ空文字。 */
  readonly pullRequest: string;
  /** ほかの機械に届く宛先でも、投稿できるようにするか。 */
  readonly write: boolean;
};

/**
 * 起動のときに渡された値を、環境変数から読んで確かめる。
 *
 * @param env - 環境変数
 * @returns 確かめた値
 * @throws ポート、PR の番号、宛先のどれかを読めないとき
 */
export function readOptions(env: Readonly<Record<string, string | undefined>>): StartOptions {
  const { VRT_COMPARE_PORT: port = "", VRT_COMPARE_HOST: host = "", PR: pullRequest = "" } = env;
  const { VRT_COMPARE_WRITE: write = "" } = env;

  if (!/^[1-9]\d*$/.test(port) || Number(port) > 65_535) {
    throw new Error("VRT_COMPARE_PORT には 1 から 65535 の番号を渡してください。");
  }
  if (!/^([1-9]\d*)?$/.test(pullRequest)) throw new Error("PR には番号を渡してください。");
  if (write !== "" && write !== "1") {
    throw new Error("VRT_COMPARE_WRITE には 1 を渡すか、何も渡さないでください。");
  }
  assertHostSpelling(host);

  return { port: Number(port), host, pullRequest, write: write === "1" };
}
