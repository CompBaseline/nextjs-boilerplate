#!/usr/bin/env node

// PR を merge してよいかを答える入口。PR を環境変数で受ける。
//
// 判定は [verdict.ts](verdict.ts)、答えの読み方と読む順は [answers.ts](answers.ts) が持つ。
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { apiReader, PULL_REQUEST_FIELDS, readBehind, readRuns } from "../../lib/actions-runs.js";
import { errorMessage } from "../../lib/error-message.js";
import { confirmInheritance } from "../inherit/confirm.js";
import { connect as connectInheritance } from "../inherit/github.js";
import {
  gather,
  readCandidate,
  readChecks,
  readConversations,
  readPullRequestRun,
  readScanSteps,
  readStatuses,
  type Source,
} from "./answers.js";
import { pullRequestNumber, SCANS, verdictOf } from "./verdict.js";

const ROOT = resolve(import.meta.dirname, "../../..");
const TIMEOUT_MS = 60_000;
const MAX_RESPONSE = 64 * 1024 * 1024;

const CANDIDATE_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ${PULL_REQUEST_FIELDS} potentialMergeCommit { oid } }
  }
}`;

const CONVERSATIONS_QUERY = `query ($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { isResolved }
      }
    }
  }
}`;

const run = promisify(execFile);

/**
 * 判定して、答えを出す。
 *
 * @returns 終了コード。merge できなければ 1
 * @throws 指定か GitHub の答えを読めないとき
 */
async function main(): Promise<number> {
  const number = pullRequestNumber((process.env["PR"] ?? "").trim());
  const evidence = await gather(connect(await repositoryName()), number, SCANS);
  const { head, reasons, skipped } = verdictOf(evidence, Date.now());

  if (skipped.length > 0) console.error(`飛ばされた検査: ${errorMessage(skipped.join(", "))}`);
  if (reasons.length > 0) {
    console.error(`❌ #${number} は、まだ merge できません（${head}）`);
    for (const reason of reasons) console.error(`- ${errorMessage(reason)}`);

    return 1;
  }
  console.error(`✅ #${number} の検査は、すべて通っています`);
  console.log(head);

  return 0;
}

/**
 * GitHub を読む操作をまとめる。
 *
 * @param repository - `owner/repo`
 * @returns 操作
 */
function connect(repository: string): Source {
  const { graphql, json, pages } = apiReader(gh, repository);
  const root = `repos/${repository}`;
  const inheritance = connectInheritance({ json, pages }, root);

  return {
    candidate: async (number) =>
      readCandidate(await graphql(CANDIDATE_QUERY, ["-F", `number=${number}`])),
    behind: async ({ head, base }) =>
      readBehind(await json([`${root}/compare/${base.sha}...${head.sha}?per_page=1`])),
    runs: async (headSha) =>
      readRuns(await pages(`${root}/actions/runs?event=pull_request&head_sha=${headSha}`), headSha),
    run: async (id, headSha) =>
      readPullRequestRun(await json([`${root}/actions/runs/${id}`]), headSha, id),
    checks: async (sha) =>
      readChecks(await pages(`${root}/commits/${sha}/check-runs?filter=latest`)),
    statuses: async (sha) =>
      readStatuses(await json([`${root}/commits/${sha}/status?per_page=100`])),
    scanSteps: async (runId, scan) =>
      readScanSteps(await pages(`${root}/actions/runs/${runId}/jobs?filter=latest`), scan),
    jobs: async (runId, attempt) => (await inheritance.jobs(runId, attempt)).finished,
    inheritable: async (subject) => (await confirmInheritance(inheritance, subject)).ids,
    unresolved: async (number) => {
      let total = 0;
      let after: string | null = null;
      do {
        const position: readonly string[] = after === null ? [] : ["-f", `after=${after}`];
        const { unresolved, next } = readConversations(
          await graphql(CONVERSATIONS_QUERY, ["-F", `number=${number}`, ...position]),
        );
        total += unresolved;
        after = next;
      } while (after !== null);

      return total;
    },
  };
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

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`❌ 判定できません: ${errorMessage(error)}`);
    process.exitCode = 2;
  },
);
