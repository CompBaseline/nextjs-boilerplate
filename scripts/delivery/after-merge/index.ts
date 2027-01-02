#!/usr/bin/env node

// merge の後に、E2E と story の比較をもう一度走らせるかを答える入口。
//
// 答えは `$GITHUB_OUTPUT` へ、検査の名前ごとに `run` か `skip` で書く。決まりは
// [README](README.md)、読む順は [decide.ts](decide.ts) が持つ。
import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";

import { apiReader, readBehind } from "../../lib/actions-runs.ts";
import { errorMessage } from "../../lib/error-message.ts";
import { readFinishedJobs } from "../../lib/finished-jobs.ts";
import { formatOutputLines } from "../../lib/github-output.ts";
import { decide, type Source } from "./decide.ts";
import { HEAD_PULLS_QUERY, MERGE_QUERY, readHeadPulls, readMerge } from "./merge.ts";
import { readCiRuns } from "./runs.ts";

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
 * GitHub の操作を組む。
 *
 * @param repository - `owner/repo`
 * @returns 読むだけの操作
 */
function connect(repository: string): Source {
  const api = apiReader(async (args) => {
    const { stdout } = await run("gh", [...args], {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_RESPONSE,
    });

    return stdout;
  }, repository);
  const base = `repos/${repository}`;

  return {
    merge: async (sha) => readMerge(await api.graphql(MERGE_QUERY, ["-f", `sha=${sha}`]), sha),
    headPulls: async (branch, head) =>
      readHeadPulls(
        await api.graphql(HEAD_PULLS_QUERY, ["-f", `branch=${branch}`, "-f", `head=${head}`]),
        head,
      ),
    behind: async (from, to) =>
      readBehind(await api.json([`${base}/compare/${from}...${to}?per_page=1`])),
    runs: async (branch, head) =>
      readCiRuns(
        await api.pages(
          `${base}/actions/runs?event=pull_request&head_sha=${head}&branch=${encodeURIComponent(branch)}`,
        ),
        branch,
      ),
    jobs: async (runId) =>
      readFinishedJobs(await api.pages(`${base}/actions/runs/${runId}/jobs?filter=latest`)),
  };
}

/**
 * 答えを出力へ書く。
 *
 * @throws 必要な環境変数が無いとき。出力へ書けないとき
 */
async function main(): Promise<void> {
  const push = { sha: required("PUSHED_SHA"), branch: required("PUSHED_BRANCH") };
  const decision = Object.entries(await decide(connect(required("GITHUB_REPOSITORY")), push));

  for (const [name, { answer, reason }] of decision) {
    console.log(`${name}: ${answer}（${reason}）`);
  }
  await appendFile(
    required("GITHUB_OUTPUT"),
    formatOutputLines(decision.map(([name, { answer }]) => `${name}=${answer}`)),
  );
}

main().catch((error: unknown) => {
  console.error(`❌ ${errorMessage(error)}`);
  process.exit(1);
});
