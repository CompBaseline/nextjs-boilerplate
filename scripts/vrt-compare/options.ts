import { assertHostSpelling } from "./access.js";

export type StartOptions = {
  readonly port: number;
  readonly host: string;
  readonly pullRequest: string;
};

export function readOptions(env: Readonly<Record<string, string | undefined>>): StartOptions {
  const { VRT_COMPARE_PORT: port = "", VRT_COMPARE_HOST: host = "", PR: pullRequest = "" } = env;

  if (!/^[1-9]\d*$/.test(port) || Number(port) > 65_535) {
    throw new Error("VRT_COMPARE_PORT には 1 から 65535 の番号を渡してください。");
  }
  if (!/^([1-9]\d*)?$/.test(pullRequest)) throw new Error("PR には番号を渡してください。");
  assertHostSpelling(host);

  return { port: Number(port), host, pullRequest };
}
