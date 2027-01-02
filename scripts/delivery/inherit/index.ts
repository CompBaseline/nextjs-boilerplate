#!/usr/bin/env node

// 基準画像の撮り直しだけの commit で、直前の commit の結果を引き継ぐ検査を答える入口。
//
// 答えは `$GITHUB_OUTPUT` へ、検査の id ごとに `inherit` か `run` で書く。決まりは
// [README](README.md) が持つ。
import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";

import { apiReader } from "../../lib/actions-runs.ts";
import { errorMessage } from "../../lib/error-message.ts";
import { formatOutputLines } from "../../lib/github-output.ts";
import { decide } from "./decide.ts";
import { connect } from "./github.ts";

const TIMEOUT_MS = 60_000;
const MAX_RESPONSE = 64 * 1024 * 1024;

const run = promisify(execFile);

/**
 * 環境変数を読む。
 *
 * @param name - 環境変数の名前
 * @returns 値
 * @throws 無いとき、空のとき
 */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} がありません`);

  return value;
}

/**
 * 答えを出力へ書く。
 *
 * @throws 必要な環境変数が無いとき。出力へ書けないとき
 */
async function main(): Promise<void> {
  const repository = required("GITHUB_REPOSITORY");
  const api = apiReader(async (args) => {
    const { stdout } = await run("gh", [...args], {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_RESPONSE,
    });

    return stdout;
  }, repository);
  const { answers, reason } = await decide(connect(api, `repos/${repository}`), {
    head: required("HEAD_SHA"),
    base: required("GITHUB_BASE_REF"),
    baseSha: required("BASE_SHA"),
    pull: Number(required("PR_NUMBER")),
  });
  const lines = Object.entries(answers).map(([id, answer]) => `${id}=${answer}`);

  console.log([reason, ...lines].join("\n"));
  await appendFile(required("GITHUB_OUTPUT"), formatOutputLines(lines));
}

main().catch((error: unknown) => {
  console.error(`❌ ${errorMessage(error)}`);
  process.exit(1);
});
