#!/usr/bin/env node

// CI の枠を見る・止める・再開する入口。
//
//   ci-queue list     PRS と、WORKERS か SLOTS を環境変数で受ける
//   ci-queue hold     PR を環境変数で受ける
//   ci-queue resume   PR を環境変数で受ける
//
// 答えの検証は [runs.ts](runs.ts)、答えがそろっているかは [snapshot.ts](snapshot.ts)、枠と一覧は
// [queue.ts](queue.ts)、止める・再開する判断は [control.ts](control.ts) が持つ。
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { errorMessage } from "../lib/error-message.js";
import { type Github, hold, resume } from "./control.js";
import {
  observe,
  pullRequestNumbers,
  renderAssigned,
  renderOthers,
  requireOpen,
  slotCount,
} from "./queue.js";
import { type HoldRecord, parseRecord } from "./record.js";
import {
  pageCount,
  type Run,
  readBehind,
  readBranchRuns,
  readJobs,
  readOpenPullRequests,
  readPullRequest,
  readRemainingCalls,
  readRun,
  readRuns,
  UNFINISHED_STATUSES,
} from "./runs.js";

const ROOT = resolve(import.meta.dirname, "../..");
/** 止めた記録の置き場所。 */
const RECORDS = join(ROOT, "tmp/ci-queue");
/** 一覧を読み直す間隔。 */
const POLL_MS = 10_000;
const TIMEOUT_MS = 60_000;
const MAX_RESPONSE = 64 * 1024 * 1024;

const PULL_REQUEST_FIELDS = `number state isCrossRepository author { login } mergeable
  autoMergeRequest { enabledAt } headRefName headRefOid baseRefName baseRef { target { oid } }`;

const ONE_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${PULL_REQUEST_FIELDS} } }
}`;

const OPEN_QUERY = `query ($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100) { totalCount nodes { ${PULL_REQUEST_FIELDS} } }
  }
}`;

const run = promisify(execFile);

/**
 * サブコマンドを選ぶ。
 *
 * @param command - サブコマンド
 * @returns 終了コード
 * @throws 知らないサブコマンドのとき
 */
async function main(command: string | undefined): Promise<number> {
  if (command === "list") {
    await list();

    return 0;
  }
  if (command === "hold" || command === "resume") return control(command);

  throw new Error("使い方: ci-queue <list|hold|resume>");
}

/**
 * 担当の PR の CI と、枠の空きを出す。
 *
 * @throws 指定か GitHub の答えを読めないとき
 */
async function list(): Promise<void> {
  const numbers = pullRequestNumbers(setting("PRS"));
  const slots = slotCount(setting("WORKERS"), setting("SLOTS"));
  const repository = await repositoryName();
  const github = connect(repository);
  const reader = {
    ...github,
    behind: async ({ head, base }: { head: { sha: string }; base: { sha: string } }) =>
      readBehind(await json([`repos/${repository}/compare/${base.sha}...${head.sha}?per_page=1`])),
  };
  const assigned = requireOpen(await Promise.all(numbers.map(github.pullRequest)));
  const ours = await Promise.all(
    assigned.map((pull) => observe(reader, pull, loadRecord(pull.number))),
  );
  console.log(renderAssigned(ours, slots, Date.now()));

  try {
    const open = readOpenPullRequests(await graphql(repository, OPEN_QUERY));
    const others = open.filter((pull) => !numbers.includes(pull.number));
    if (others.length === 0) return;
    const theirs = await Promise.all(others.map((pull) => observe(reader, pull, null)));
    console.log(`\n${renderOthers(theirs, Date.now())}`);
  } catch (error) {
    console.error(`⚠️ 担当でない PR は読めませんでした: ${errorMessage(error)}`);
  }
}

/**
 * PR 1 本の CI を止めるか、再開する。
 *
 * @param command - どちらをするか
 * @returns 終了コード。断ったときと一部が残ったときは 1
 * @throws 指定か記録、GitHub の答えを読めないとき
 */
async function control(command: "hold" | "resume"): Promise<number> {
  const [number, ...rest] = pullRequestNumbers(setting("PR"));
  if (number === undefined || rest.length > 0) throw new Error("PR に、番号を 1 つ渡してください");

  const act = command === "hold" ? hold : resume;
  const ending = await act(
    {
      github: connect(await repositoryName()),
      wait: () => delay(POLL_MS),
      save: saveRecord,
      tell: (line) => console.error(line),
    },
    number,
    loadRecord(number),
  );
  console.error(`${ending.settled ? "✅" : "❌"} ${ending.message}`);

  return ending.settled ? 0 : 1;
}

/**
 * リポジトリを決めて、GitHub の操作をまとめる。
 *
 * @param repository - `owner/repo`
 * @returns GitHub の操作
 */
function connect(repository: string): Github {
  /**
   * run に操作を送る。
   *
   * @param runId - run の ID
   * @param action - 送る操作
   */
  const send = async (runId: number, action: "cancel" | "rerun") => {
    await gh(["api", "-X", "POST", `repos/${repository}/actions/runs/${runId}/${action}`]);
  };

  return {
    pullRequest: async (number) =>
      readPullRequest(await graphql(repository, ONE_QUERY, ["-F", `number=${number}`])),
    runs: async (headSha) =>
      readRuns(
        await pages(`repos/${repository}/actions/runs?event=pull_request&head_sha=${headSha}`),
        headSha,
      ),
    unfinished: async (branch) => {
      const found: Run[] = [];
      for (const status of UNFINISHED_STATUSES) {
        const query = new URLSearchParams({ event: "pull_request", branch, status });
        found.push(
          ...readBranchRuns(await pages(`repos/${repository}/actions/runs?${query}`), branch),
        );
      }

      return found;
    },
    run: async (runId, headSha) =>
      readRun(await json([`repos/${repository}/actions/runs/${runId}`]), headSha, runId),
    jobs: async (runId) =>
      readJobs(await pages(`repos/${repository}/actions/runs/${runId}/jobs?filter=latest`)),
    cancel: (runId) => send(runId, "cancel"),
    rerun: (runId) => send(runId, "rerun"),
    remainingCalls: async () => {
      const endpoints = [`repos/${repository}`, "rate_limit"];

      return readRemainingCalls(
        await Promise.all(endpoints.map((endpoint) => gh(["api", "-i", endpoint]))),
      );
    },
  };
}

/**
 * ページに分かれた一覧を、最後まで読む。
 *
 * @param endpoint - 一覧の宛先。問い合わせを 1 つ以上含むもの
 * @returns すべてのページの答え
 */
async function pages(endpoint: string): Promise<readonly unknown[]> {
  /**
   * 1 ページを読む。
   *
   * @param number - ページの番号
   * @returns 答え
   */
  const page = (number: number) => json([`${endpoint}&per_page=100&page=${number}`]);
  const first = await page(1);
  const rest = Array.from({ length: pageCount(first) - 1 }, (_, index) => page(index + 2));

  return [first, ...(await Promise.all(rest))];
}

/**
 * GraphQL で読む。
 *
 * @param repository - `owner/repo`
 * @param query - 問い合わせ
 * @param variables - `gh` に渡す、ほかの変数
 * @returns 答え
 */
function graphql(
  repository: string,
  query: string,
  variables: readonly string[] = [],
): Promise<unknown> {
  const [owner, name] = repository.split("/");

  return json([
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    ...variables,
  ]);
}

/**
 * `gh api` の答えを JSON として読む。
 *
 * @param args - `gh api` の引数
 * @returns 答え
 */
async function json(args: readonly string[]): Promise<unknown> {
  return JSON.parse(await gh(["api", ...args]));
}

/**
 * このリポジトリの名前を読む。
 *
 * @returns `owner/repo`
 */
async function repositoryName(): Promise<string> {
  const name = await gh(["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"]);

  return name.trim();
}

/**
 * `gh` を呼ぶ。
 *
 * @param args - 引数
 * @returns 標準出力
 * @throws `gh` が失敗したとき。時間を超えたとき
 */
async function gh(args: readonly string[]): Promise<string> {
  const { stdout } = await run("gh", [...args], {
    cwd: ROOT,
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_RESPONSE,
  });

  return stdout;
}

/**
 * 止めた記録を読む。
 *
 * @param number - PR の番号
 * @returns 記録。無ければ null
 * @throws 記録が壊れているとき
 */
function loadRecord(number: number): HoldRecord | null {
  let source: string;
  try {
    source = readFileSync(recordFile(number), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;

    throw error;
  }

  return parseRecord(source, number);
}

/**
 * 止めた記録を、途中で切れた形を残さずに書く。
 *
 * @param record - 書く記録
 */
function saveRecord(record: HoldRecord): void {
  const file = recordFile(record.pullRequest);
  mkdirSync(RECORDS, { recursive: true });
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(draft, file);
}

/**
 * 止めた記録のファイル。
 *
 * @param number - PR の番号
 * @returns パス
 */
function recordFile(number: number): string {
  return join(RECORDS, `${number}.json`);
}

/**
 * 環境変数を読む。
 *
 * @param name - 変数の名前
 * @returns 前後の空白を除いた値。無ければ空文字
 */
function setting(name: string): string {
  return (process.env[name] ?? "").trim();
}

main(process.argv[2]).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`❌ ${errorMessage(error)}`);
    process.exitCode = 2;
  },
);
