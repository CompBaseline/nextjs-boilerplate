/**
 * GitHub Actions の run、job、PR の読み方。
 *
 * @remarks
 * 通信は呼び出し側が持つ。
 */
import { compareText } from "./compare-text.ts";

const PAGE_SIZE = 100;
/** 一覧が欠けているかもしれない間。run が作られてからの時間。 */
const UNSETTLED_MS = 120_000;
/** `head_sha` で絞った run の一覧を、GitHub が返す件数の上限。 */
const LISTING_LIMIT = 1000;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const SHA = /^[0-9a-f]{40}$/;

/** PR の検査をまとめて走らせる workflow。 */
export const CI_WORKFLOW = ".github/workflows/ci.yaml";

/** どの run も初めから判断し直すので、飛ばされていない中でいちばん新しい run だけで決める workflow。 */
export const REJUDGING_WORKFLOWS: ReadonlySet<string> = new Set([
  ".github/workflows/baseline-approval.yaml",
  ".github/workflows/label-gate.yaml",
]);

const RUNNING = "in_progress";
const COMPLETED = "completed";
/**
 * 終わっていない run の状態。進む順。
 *
 * @remarks
 * この順に 1 つずつ一覧を読む。途中で次の状態へ進んだ run も、後の一覧で見つかる。
 */
export const UNFINISHED_STATUSES: readonly string[] = [
  "requested",
  "waiting",
  "pending",
  "queued",
  RUNNING,
];

const OUTCOMES: ReadonlyMap<string, Outcome> = new Map([
  ["success", "passed"],
  ["neutral", "passed"],
  ["skipped", "skipped"],
  ["cancelled", "cancelled"],
  ["failure", "failed"],
  ["timed_out", "failed"],
  ["action_required", "failed"],
  ["startup_failure", "failed"],
  ["stale", "failed"],
]);

const MERGEABILITIES: ReadonlyMap<string, Mergeability> = new Map([
  ["MERGEABLE", "clean"],
  ["CONFLICTING", "conflicting"],
  ["UNKNOWN", "undecided"],
]);

/** PR の問い合わせで頼む項目。{@link readPullRequest} が読む。 */
export const PULL_REQUEST_FIELDS = `number state isCrossRepository author { login } mergeable
  autoMergeRequest { enabledAt } headRefName headRefOid baseRefName baseRef { target { oid } }`;

/** `gh` を呼び、標準出力を返す関数。 */
export type Gh = (args: readonly string[]) => Promise<string>;

/** GitHub の API の呼び方。どれも、答えを確かめずに返す。 */
export type Api = {
  /** `gh api` の引数を渡して読む。 */
  readonly json: (args: readonly string[]) => Promise<unknown>;
  /** ページに分かれた一覧を最後まで読む。宛先は、問い合わせを 1 つ以上含むもの。 */
  readonly pages: (endpoint: string) => Promise<readonly unknown[]>;
  /** GraphQL で読む。`owner` と `name` は渡さなくてよい。 */
  readonly graphql: (query: string, variables?: readonly string[]) => Promise<unknown>;
};

/** 終わった run の結論を、扱いの違いだけで分けたもの。 */
type Outcome = "cancelled" | "failed" | "passed" | "skipped";

/** base と衝突しているか。`undecided` は GitHub が計算している間。 */
type Mergeability = "clean" | "conflicting" | "undecided";

/** run の状態。終わっていれば結論。 */
export type RunState = Outcome | "running" | "waiting";

/** head 1 つに対する、workflow 1 本の実行。 */
export type Run = {
  readonly id: number;
  /** 検査した head のコミット。 */
  readonly head: string;
  /** workflow の定義ファイルのパス。 */
  readonly workflow: string;
  readonly state: RunState;
  /** 何回目の試行か。再実行すると ID はそのままで増える。 */
  readonly attempt: number;
  /** 最初の試行が作られた時刻。再実行しても変わらない。 */
  readonly createdAt: string;
  /** GitHub が run とつなげた、開いている PR の番号。 */
  readonly pullRequests: readonly number[];
};

/** run の中の job。 */
export type Job = { readonly name: string; readonly finished: boolean };

/** 止める・再開するの判断に使う、PR の項目。 */
export type PullRequest = {
  readonly number: number;
  readonly open: boolean;
  readonly fork: boolean;
  /** `gh` にログインしているアカウントが作った PR か。 */
  readonly mine: boolean;
  readonly autoMerge: boolean;
  readonly head: Ref;
  readonly base: Ref;
  readonly mergeability: Mergeability;
};

/** ブランチの名前と、その先頭のコミット。 */
export type Ref = { readonly name: string; readonly sha: string };

/**
 * 一覧の本数が、一緒に返った総数と合わないこと。
 *
 * @remarks
 * 多くの run の状態が一度に変わる間、GitHub は、状態で絞った一覧を総数より少なく返す。少し待つと合う。
 */
export class MiscountedList extends Error {}

/** GitHub の答えから読む項目。中身の形は、読む所で確かめる。 */
type Fields = {
  readonly [K in
    | "annotations_count"
    | "app"
    | "associatedPullRequests"
    | "author"
    | "autoMergeRequest"
    | "baseRef"
    | "baseRefName"
    | "behind_by"
    | "check_runs"
    | "conclusion"
    | "context"
    | "created_at"
    | "data"
    | "details_url"
    | "endCursor"
    | "event"
    | "filename"
    | "files"
    | "filteredCount"
    | "hasNextPage"
    | "head_branch"
    | "head_sha"
    | "headRefName"
    | "headRefOid"
    | "id"
    | "isCrossRepository"
    | "isResolved"
    | "jobs"
    | "login"
    | "mergeCommit"
    | "merged"
    | "mergeable"
    | "name"
    | "nodes"
    | "number"
    | "object"
    | "oid"
    | "output"
    | "pageInfo"
    | "parents"
    | "path"
    | "potentialMergeCommit"
    | "pull_requests"
    | "pullRequest"
    | "pullRequests"
    | "ref"
    | "repository"
    | "reviewThreads"
    | "run_attempt"
    | "sha"
    | "slug"
    | "state"
    | "status"
    | "statuses"
    | "steps"
    | "target"
    | "timelineItems"
    | "total_count"
    | "totalCount"
    | "tree"
    | "type"
    | "viewer"
    | "workflow_runs"]?: unknown;
};

/**
 * リポジトリ 1 つの API を読む関数の組を作る。
 *
 * @param gh - `gh` を呼ぶ関数
 * @param repository - `owner/repo`
 * @returns 関数の組
 */
export function apiReader(gh: Gh, repository: string): Api {
  const slash = repository.indexOf("/");
  const owner = repository.slice(0, slash);
  const name = repository.slice(slash + 1);
  /**
   * 答えを JSON として読む。
   *
   * @param args - `gh api` の引数
   * @returns 答え
   */
  const json = async (args: readonly string[]): Promise<unknown> =>
    JSON.parse(await gh(["api", ...args]));

  return {
    json,
    pages: async (endpoint) => {
      /**
       * 1 ページを読む。
       *
       * @param number - ページの番号
       * @returns 答え
       */
      const page = (number: number) => json([`${endpoint}&per_page=${PAGE_SIZE}&page=${number}`]);
      const first = await page(1);
      const rest = Array.from({ length: pageCount(first) - 1 }, (_, index) => page(index + 2));

      return [first, ...(await Promise.all(rest))];
    },
    graphql: (query, variables = []) =>
      json([
        "graphql",
        "-f",
        `query=${query}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        ...variables,
      ]),
  };
}

/**
 * 一覧の 1 ページ目から、読むページの数を決める。
 *
 * @param firstPage - 1 ページ目の答え
 * @returns ページの数。0 件でも 1
 * @throws 総数を読めないとき。上限に届いていて、欠けがありうるとき
 */
export function pageCount(firstPage: unknown): number {
  const total = count(record(firstPage).total_count);
  if (total >= LISTING_LIMIT) throw unreadable(`一覧の上限（${LISTING_LIMIT} 件）に届いています`);

  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/**
 * run の一覧を読む。
 *
 * @param pages - すべてのページの答え
 * @param headSha - 一覧を頼んだ head
 * @returns run の並び。総数 0 を読めたときだけ空
 * @throws 件数が合わないとき。知らない状態や結論、頼んでいない run があるとき
 */
export function readRuns(pages: readonly unknown[], headSha: string): readonly Run[] {
  return listed(pages, "workflow_runs").map((value) => runOn(value, headSha));
}

/**
 * run 1 本を読む。
 *
 * @param answer - run の答え
 * @param headSha - その run のはずの head
 * @param runId - 頼んだ run の ID
 * @returns run
 * @throws ほかの run か head、event のとき。知らない状態や結論があるとき
 */
export function readRun(answer: unknown, headSha: string, runId: number): Run {
  const run = runOn(answer, headSha);
  if (run.id !== runId) throw unreadable("頼んでいない run です");

  return run;
}

/**
 * ブランチで絞った run の一覧を読む。前の head の run も入る。
 *
 * @param pages - すべてのページの答え
 * @param branch - 一覧を頼んだブランチ
 * @returns run の並び
 * @throws 件数が合わないとき。知らない状態や結論、頼んでいない run があるとき
 */
export function readBranchRuns(pages: readonly unknown[], branch: string): readonly Run[] {
  return listed(pages, "workflow_runs").map((value) => {
    const run = record(value);
    if (run.head_branch !== branch) throw unreadable("頼んでいない run です");

    return pullRequestRun(run);
  });
}

/**
 * PR で始まった run の項目を読む。
 *
 * @param run - run の項目
 * @returns run
 * @throws ほかの event の run のとき。知らない状態や結論があるとき
 */
function pullRequestRun(run: Fields): Run {
  if (run.event !== "pull_request") throw unreadable("頼んでいない run です");

  return {
    id: count(run.id),
    head: sha(run.head_sha),
    workflow: text(run.path),
    state: runState(run),
    attempt: count(run.run_attempt),
    createdAt: instant(run.created_at),
    pullRequests: list(run.pull_requests).map((pull) => count(record(pull).number)),
  };
}

/**
 * run を読み、頼んだ head のものかを確かめる。
 *
 * @param answer - run の答え
 * @param headSha - その run のはずの head
 * @returns run
 * @throws ほかの head か event の run のとき。知らない状態や結論があるとき
 */
function runOn(answer: unknown, headSha: string): Run {
  const run = pullRequestRun(record(answer));
  if (run.head !== headSha) throw unreadable("頼んでいない run です");

  return run;
}

/**
 * job の一覧を読む。
 *
 * @remarks
 * 前の job を待っている job は、始められるようになるまで一覧に出ない。
 *
 * @param pages - すべてのページの答え
 * @returns job の並び
 * @throws 件数が合わないとき。知らない状態があるとき
 */
export function readJobs(pages: readonly unknown[]): readonly Job[] {
  return listed(pages, "jobs").map((value) => {
    const job = record(value);

    return { name: text(job.name), finished: isFinished(text(job.status)) };
  });
}

/**
 * PR 1 本の答えを読む。
 *
 * @param answer - GraphQL の答え
 * @returns PR
 * @throws PR が無いとき。知らない値があるとき
 */
export function readPullRequest(answer: unknown): PullRequest {
  const data = record(record(answer).data);

  return pullRequest(record(data.repository).pullRequest, viewerOf(data));
}

/**
 * 開いている PR の一覧を読む。
 *
 * @param answer - GraphQL の答え
 * @returns PR の並び
 * @throws 1 回の答えに全部が入っていないとき。知らない値があるとき
 */
export function readOpenPullRequests(answer: unknown): readonly PullRequest[] {
  const data = record(record(answer).data);
  const connection = record(record(data.repository).pullRequests);
  const nodes = list(connection.nodes);
  if (count(connection.totalCount) !== nodes.length) throw unreadable("件数が合いません");

  return nodes.map((node) => pullRequest(node, viewerOf(data)));
}

/**
 * base から遅れているコミットの数を読む。
 *
 * @param answer - base と head を比べた答え
 * @returns コミットの数
 * @throws 数を読めないとき
 */
export function readBehind(answer: unknown): number {
  return count(record(answer).behind_by);
}

/**
 * workflow ごとに、いまの結果とみなす run を 1 本ずつ選ぶ。
 *
 * @remarks
 * ラベルで動く workflow は、条件に合わないラベルでも run を作り、全体が飛ばされる。それを最新とみなすと、
 * 前の run の失敗や取り消しが隠れるので、飛ばされていない run を先に選ぶ。
 *
 * @param runs - 同じ head の run
 * @returns 選んだ run。workflow の順
 */
export function currentRuns(runs: readonly Run[]): readonly Run[] {
  const newestFirst = [...runs].sort(
    (a, b) => compareText(b.createdAt, a.createdAt) || b.id - a.id,
  );
  const current = new Map<string, Run>();
  for (const run of newestFirst) {
    const chosen = current.get(run.workflow);
    if (chosen === undefined || (chosen.state === "skipped" && run.state !== "skipped")) {
      current.set(run.workflow, run);
    }
  }

  return [...current.values()].sort((a, b) => compareText(a.workflow, b.workflow));
}

/**
 * PR の run だけを取り出す。
 *
 * @remarks
 * 同じコミットから 2 つの PR を作ると、head で引いた一覧に両方の run が入る。
 *
 * @param runs - 同じ head の run
 * @param number - PR の番号
 * @returns その PR だけにつながる run と、どの PR のものか決められない run があるか
 */
export function runsOf(
  runs: readonly Run[],
  number: number,
): { readonly own: readonly Run[]; readonly doubtful: boolean } {
  return {
    own: runs.filter((run) => run.pullRequests.length === 1 && run.pullRequests[0] === number),
    doubtful: runs.some((run) => run.pullRequests.length !== 1),
  };
}

/**
 * GitHub の一覧が、まだ欠けているかもしれないか。
 *
 * @remarks
 * GitHub は run を少しずつ登録する。
 *
 * @param runs - 一覧の run。1 本以上
 * @param now - いまの時刻（ミリ秒）
 * @returns いちばん新しい run が作られてから 2 分たっていなければ true
 */
export function isSettling(runs: readonly Run[], now: number): boolean {
  return now - Math.max(...runs.map((run) => Date.parse(run.createdAt))) < UNSETTLED_MS;
}

/**
 * run か検査が終わっていないか。
 *
 * @param run - 見る run か検査
 * @returns 走っているか待っていれば true
 */
export function isUnfinished(run: Pick<Run, "state">): boolean {
  return run.state === "running" || run.state === "waiting";
}

/**
 * 人に見せる workflow の名前。
 *
 * @param run - workflow のパスを持つもの
 * @returns ファイル名から拡張子を除いたもの
 */
export function workflowName(run: { readonly workflow: string }): string {
  return run.workflow.replace(/^.*\//, "").replace(/\.ya?ml$/, "");
}

/**
 * PR の項目を読む。
 *
 * @param value - PR の値
 * @param viewer - `gh` にログインしているアカウント
 * @returns PR
 * @throws 読めない項目があるとき
 */
function pullRequest(value: unknown, viewer: string): PullRequest {
  const pull = record(value);
  const mergeability = MERGEABILITIES.get(text(pull.mergeable));
  if (mergeability === undefined) throw unreadable("知らない mergeable です");

  return {
    number: count(pull.number),
    open: text(pull.state) === "OPEN",
    fork: flag(pull.isCrossRepository),
    mine: pull.author !== null && text(record(pull.author).login) === viewer,
    autoMerge: pull.autoMergeRequest !== null,
    head: { name: text(pull.headRefName), sha: sha(pull.headRefOid) },
    base: { name: text(pull.baseRefName), sha: sha(record(record(pull.baseRef).target).oid) },
    mergeability,
  };
}

/**
 * `gh` にログインしているアカウントを読む。
 *
 * @param data - GraphQL の `data`
 * @returns アカウントの名前
 * @throws 名前を読めないとき
 */
function viewerOf(data: Fields): string {
  return text(record(data.viewer).login);
}

/**
 * 分けて返された一覧をつなぎ、欠けも重なりも無いことを確かめる。
 *
 * @param pages - すべてのページの答え
 * @param key - 一覧の項目
 * @returns 一覧の中身
 * @throws 総数と件数が合わないときは {@link MiscountedList}。ID が重なるとき
 */
export function listed(
  pages: readonly unknown[],
  key: "check_runs" | "jobs" | "workflow_runs",
): readonly unknown[] {
  const answers = pages.map(record);
  const items = answers.flatMap((answer) => list(answer[key]));
  const ids = new Set(items.map((item) => count(record(item).id)));
  if (answers.length === 0 || answers.some((answer) => count(answer.total_count) !== ids.size)) {
    throw new MiscountedList("GitHub の答えを読めません: 件数が合いません");
  }
  if (ids.size !== items.length) throw unreadable("ID が重なっています");

  return items;
}

/**
 * 状態と結論の組を、1 つの状態に読む。
 *
 * @param run - run か検査の項目
 * @returns 1 つの状態
 * @throws 知らない組のとき
 */
export function runState(run: Pick<Fields, "conclusion" | "status">): RunState {
  const status = text(run.status);
  if (!isFinished(status)) {
    if (run.conclusion !== null) throw unreadable("終わっていない run に結論があります");

    return status === RUNNING ? "running" : "waiting";
  }
  const outcome = OUTCOMES.get(text(run.conclusion));
  if (outcome === undefined) throw unreadable("知らない結論です");

  return outcome;
}

/**
 * 状態の綴りが、終わったことを表すか。
 *
 * @param status - run か job の状態
 * @returns 終わっていれば true
 * @throws 知らない綴りのとき
 */
function isFinished(status: string): boolean {
  if (status !== COMPLETED && !UNFINISHED_STATUSES.includes(status))
    throw unreadable("知らない状態です");

  return status === COMPLETED;
}

/**
 * 項目を持つ値として読む。
 *
 * @param value - 確かめる値
 * @returns 値の項目
 * @throws オブジェクトでないとき
 */
export function record(value: unknown): Fields {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw unreadable("項目がありません");
  }

  return Object.fromEntries(Object.entries(value));
}

/**
 * 一覧として読む。
 *
 * @param value - 確かめる値
 * @returns 一覧
 * @throws 配列でないとき
 */
export function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw unreadable("一覧がありません");

  return value;
}

/**
 * 空でない文字列として読む。
 *
 * @param value - 確かめる値
 * @returns 文字列
 * @throws 文字列でないとき。空のとき
 */
export function text(value: unknown): string {
  if (typeof value !== "string" || value === "") throw unreadable("文字列がありません");

  return value;
}

/**
 * GitHub の時刻として読む。
 *
 * @param value - 確かめる値
 * @returns 時刻。文字の順が時刻の順になる綴り
 * @throws その綴りでないとき
 */
function instant(value: unknown): string {
  const read = text(value);
  if (!INSTANT.test(read)) throw unreadable("時刻の綴りではありません");

  return read;
}

/**
 * コミットの SHA として読む。
 *
 * @param value - 確かめる値
 * @returns SHA
 * @throws SHA の綴りでないとき
 */
export function sha(value: unknown): string {
  const read = text(value);
  if (!SHA.test(read)) throw unreadable("SHA の綴りではありません");

  return read;
}

/**
 * 件数や番号として読む。
 *
 * @param value - 確かめる値
 * @returns 0 以上の整数
 * @throws 0 以上の整数でないとき
 */
export function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw unreadable("0 以上の整数ではありません");
  }

  return value;
}

/**
 * 真偽値として読む。
 *
 * @param value - 確かめる値
 * @returns 真偽値
 * @throws 真偽値でないとき
 */
export function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw unreadable("真偽値がありません");

  return value;
}

/**
 * 読めない答えを表すエラーを作る。
 *
 * @param reason - 読めない理由
 * @returns エラー
 */
export function unreadable(reason: string): Error {
  return new Error(`GitHub の答えを読めません: ${reason}`);
}
