import { assertPlainArgument, parseOnly } from "./worktree.js";

/** 見る対象ごとの make の変数と、既定のポート。開発サーバー（3000）と Storybook（6006）を避ける。 */
export const REVIEW_KNOBS = {
  vrt: { only: "VRT_ONLY", port: "VRT_REVIEW_PORT", defaultPort: "6106" },
  e2e: { only: "E2E_ONLY", port: "E2E_REVIEW_PORT", defaultPort: "3200" },
} as const;

/** 見る対象。 */
export type ReviewTarget = keyof typeof REVIEW_KNOBS;

/** 見直しのために渡された値。 */
export type ReviewOptions = {
  readonly kind: ReviewTarget;
  readonly branch: string;
  readonly only: string[];
  /** 成果物を引く CI の実行。渡されなければ null。 */
  readonly run: string | null;
  readonly port: number;
};

/**
 * 見直しのために渡された値を、環境変数から読んで確かめる。
 *
 * @param kind - 見る対象
 * @param env - 環境変数
 * @returns 確かめた値
 * @throws ブランチ、実行、ポートのどれかを読めないとき
 */
export function readOptions(
  kind: ReviewTarget,
  env: Readonly<Record<string, string | undefined>>,
): ReviewOptions {
  const knobs = REVIEW_KNOBS[kind];
  const { BRANCH: branch = "", RUN: run = "" } = env;
  const port = env[knobs.port] ?? knobs.defaultPort;
  // 撮った一式は次の番号のポートで配るので、配るときは上限を 1 つ下げる。
  const highest = run === "" ? 65_535 : 65_534;

  assertPlainArgument("BRANCH", branch);
  if (run !== "") assertPlainArgument("RUN", run);
  if (!/^[1-9]\d*$/.test(port) || Number(port) > highest) {
    throw new Error(`${knobs.port} には 1 から ${highest} の番号を渡してください。`);
  }

  return {
    kind,
    branch,
    only: parseOnly(env[knobs.only] ?? ""),
    run: run === "" ? null : run,
    port: Number(port),
  };
}
