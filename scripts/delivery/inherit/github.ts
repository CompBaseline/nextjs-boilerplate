// 引き継ぐかを決めるのに使う、GitHub の答えの読み方。
import { parseRunsPage } from "../../ci-gate/runs.ts";
import { findMismatches, isWhole, parseSuitesPage } from "../../ci-gate/suites.ts";
import {
  type Api,
  count,
  list,
  listed,
  type Run,
  type RunState,
  readBehind,
  readRun,
  record,
  runState,
  sha,
  text,
  unreadable,
} from "../../lib/actions-runs.ts";
import { type FinishedJob, ranThrough, readFinishedJobs } from "../../lib/finished-jobs.ts";
import { SCOPING_JOB } from "../../lib/judged-base.ts";
import { ANSWERING_JOB, INHERITED, inheritedMark, outOfScopeMark } from "./checks.ts";

/** commit の親と、親から変えたファイル。 */
export type Commit = {
  readonly parents: readonly string[];
  readonly files: readonly { readonly path: string; readonly status: string }[];
};

/** run の job を、2 つの読み方で読んだもの。 */
export type RunJobs = {
  readonly finished: readonly FinishedJob[];
  readonly states: readonly { readonly name: string; readonly state: RunState }[];
};

/** 使う GitHub の操作。読むだけで、読めない答えは投げる。 */
export type Source = {
  readonly commit: (sha: string) => Promise<Commit>;
  /** commit にある物の種類。サブモジュールの指し先なら `submodule`。 */
  readonly kind: (path: string, commit: string) => Promise<string>;
  /** ブランチの、いまの先頭。 */
  readonly tip: (branch: string) => Promise<string>;
  /** head が base から遅れているコミットの数。 */
  readonly behind: (base: string, head: string) => Promise<number>;
  /** その head の、PR で始まった run。 */
  readonly runs: (head: string) => Promise<readonly Run[]>;
  readonly verifyExternal: (commit: string) => Promise<void>;
  readonly jobs: (runId: number, attempt: number) => Promise<RunJobs>;
};

/**
 * GitHub の操作を組む。
 *
 * @param api - API の呼び方
 * @param root - 宛先の、リポジトリまでの部分
 * @returns 読むだけの操作
 */
export function connect({ json, pages }: Pick<Api, "json" | "pages">, root: string): Source {
  /**
   * コミットに付いた Actions 外の検査が揃っているかを確認する。
   * @param commit - 読む対象のコミット SHA
   * @throws 一覧が欠けているとき、結果が通っていないとき
   */
  const verifyExternal = async (commit: string): Promise<void> => {
    const [checks, status] = await Promise.all([
      pages(`${root}/commits/${commit}/check-runs?filter=latest`),
      json([`${root}/commits/${commit}/status?per_page=100`]),
    ]);
    const external = listed(checks, "check_runs")
      .map(record)
      .filter((check) => text(record(check.app).slug) !== "github-actions");
    const statuses = list(record(status).statuses);
    if (
      external.some((check) => {
        const state = runState(check);
        const app = text(record(check.app).slug);
        return (
          (state !== "passed" && state !== "skipped") ||
          (app === "github-advanced-security" &&
            (count(record(check.output).annotations_count) > 0 ||
              (state === "passed" && check.conclusion !== "success")))
        );
      }) ||
      statuses.length !== count(record(status).total_count) ||
      statuses.some((entry) => record(entry).state !== "success")
    ) {
      throw unreadable("直前の commit の外部検査や commit status が揃っていません");
    }
  };

  return {
    commit: async (head) => readCommit(await json([`${root}/commits/${head}`]), head),
    kind: async (path, commit) =>
      readKind(await json([`${root}/contents/${path}?ref=${commit}`]), path),
    tip: async (branch) => {
      const path = branch.split("/").map(encodeURIComponent).join("/");

      return readTip(await json([`${root}/git/ref/heads/${path}`]), branch);
    },
    behind: async (base, head) =>
      readBehind(await json([`${root}/compare/${base}...${head}?per_page=1`])),
    runs: async (head) => {
      const [runs, suites] = await Promise.all([
        pages(`${root}/actions/runs?head_sha=${head}`),
        pages(`${root}/commits/${head}/check-suites?app_id=15368`),
      ]);
      const entries = listed(runs, "workflow_runs");
      const parsedRuns = runs.flatMap((page) => parseRunsPage(JSON.stringify(page)).runs);
      const parsedSuites = suites.map((page) => parseSuitesPage(JSON.stringify(page)));
      const mismatches = findMismatches(
        parsedSuites.flatMap((page) => page.suites),
        new Set(parsedRuns.map((run) => run.suiteId)),
        parsedRuns.filter((run) => run.event === "pull_request"),
      );
      if (!isWhole(parsedSuites) || mismatches.length > 0) {
        throw unreadable("直前の commit の実行一覧と check suite が一致しません");
      }
      await verifyExternal(head);
      return entries
        .filter((value) => record(value).event === "pull_request")
        .map((value) => readRun(value, head, count(record(value).id)));
    },
    verifyExternal,
    jobs: async (runId, attempt) =>
      readRunJobs(
        await pages(
          `${root}/actions/runs/${runId}/attempts/${attempt}/jobs?exclude_pull_requests=true`,
        ),
      ),
  };
}

/**
 * commit の親と、変えたファイルを読む。
 *
 * @param answer - commit の答え
 * @param head - 頼んだ commit
 * @returns 親と、変えたファイル
 * @throws ほかの commit のとき。読めない項目があるとき
 */
export function readCommit(answer: unknown, head: string): Commit {
  const commit = record(answer);
  if (sha(commit.sha) !== head) throw unreadable("頼んでいないコミットです");

  return {
    parents: list(commit.parents).map((parent) => sha(record(parent).sha)),
    files: list(commit.files).map((value) => {
      const file = record(value);

      return { path: text(file.filename), status: text(file.status) };
    }),
  };
}

/**
 * commit にある物の種類を読む。
 *
 * @param answer - 中身の答え
 * @param path - 頼んだパス
 * @returns 種類
 * @throws ほかのパスのとき。読めない項目があるとき
 */
export function readKind(answer: unknown, path: string): string {
  const content = record(answer);
  if (content.path !== path) throw unreadable("頼んでいないパスです");

  return text(content.type);
}

/**
 * ブランチの先頭を読む。
 *
 * @param answer - ref の答え
 * @param branch - 頼んだブランチ
 * @returns 先頭のコミット
 * @throws ほかのブランチのとき。読めない項目があるとき
 */
export function readTip(answer: unknown, branch: string): string {
  const { object, ref } = record(answer);
  if (ref !== `refs/heads/${branch}`) throw unreadable("頼んでいないブランチです");

  return sha(record(object).sha);
}

/**
 * run の job を読む。
 *
 * @param pages - 最新の試行の job の一覧。すべてのページ
 * @returns 成功したかまで読んだ job と、job ごとの状態
 * @throws 件数が合わないとき。知らない状態や結論があるとき
 */
export function readRunJobs(pages: readonly unknown[]): RunJobs {
  return {
    finished: readFinishedJobs(pages),
    states: listed(pages, "jobs")
      .map(record)
      .map((job) => ({ name: text(job.name), state: runState(job) })),
  };
}

/** 走らなかった検査の id。理由ごとに分ける。 */
type Absences = {
  /** 直前の commit から引き継いだと書いてあるもの。 */
  readonly inherited: readonly string[];
  /** 理由が書いていないもの。 */
  readonly unexplained: readonly string[];
};

/**
 * 通った CI の run で、走らなかった検査を、書いてある理由で分ける。
 *
 * @param jobs - run の job
 * @returns 引き継いだ検査と、理由の無い検査。差分が届かない検査は、どちらにも入れない
 */
export function absencesIn(jobs: readonly FinishedJob[]): Absences {
  const absent = INHERITED.filter(({ verdict }) => !hasPassed(jobs, verdict))
    .filter(
      ({ canBeOutOfScope, id }) =>
        !(canBeOutOfScope && hasPassed(jobs, SCOPING_JOB, outOfScopeMark(id))),
    )
    .map(({ id }) => id);
  const inherited = absent.filter((id) => hasPassed(jobs, ANSWERING_JOB, inheritedMark(id)));

  return { inherited, unexplained: absent.filter((id) => !inherited.includes(id)) };
}

/**
 * job と、その step が成功しているか。
 *
 * @param jobs - run の job
 * @param name - job の名前
 * @param steps - 成功しているはずの step
 * @returns どれも 1 つだけあり、成功していれば true
 */
function hasPassed(jobs: readonly FinishedJob[], name: string, ...steps: string[]): boolean {
  return ranThrough(jobs, { verdict: name, machines: [name], steps });
}
