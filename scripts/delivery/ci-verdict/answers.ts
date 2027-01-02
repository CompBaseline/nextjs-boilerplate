// この道具だけが使う、GitHub の答えの読み方と、読む順。規則は [README](README.md) が持つ。

import {
  CI_WORKFLOW,
  count,
  flag,
  isUnfinished,
  list,
  listed,
  type PullRequest,
  type Run,
  type RunState,
  readPullRequest,
  readRun,
  record,
  runState,
  runsOf,
  sha,
  text,
  unreadable,
} from "../../lib/actions-runs.js";
import type { FinishedJob } from "../../lib/finished-jobs.js";
import { isJudgedAgainst } from "../../lib/judged-base.js";
import { ANSWERING_JOB } from "../inherit/checks.js";
import type { Subject } from "../inherit/confirm.js";
import { absencesIn } from "../inherit/github.js";

/** GitHub Actions が付ける検査の app。 */
const ACTIONS_APP = "github-actions";
/** code scanning の結果を付ける app。 */
export const CODE_SCANNING_APP = "github-advanced-security";
const RUN_URL = /\/actions\/runs\/(\d+)\//;
const SKIPPED = "skipped";
const SUCCESS = "success";

/** 判定する PR。 */
export type Candidate = {
  readonly pull: PullRequest;
  /** base へ試しに merge したコミット。GitHub がまだ作っていなければ null。 */
  readonly mergeCommit: string | null;
};

/** コミットに付いた検査。 */
export type Check = {
  readonly id: number;
  /** 付けた app。 */
  readonly app: string;
  readonly name: string;
  readonly state: RunState;
  /** 結論の綴り。終わっていなければ null。 */
  readonly conclusion: string | null;
  readonly annotations: number;
  /** GitHub Actions の検査なら、その run の ID。 */
  readonly runId: number | null;
};

/** コミットに付いた commit status。context ごとの最新。 */
export type Status = { readonly context: string; readonly state: string };

/** job の中の step。 */
type Step = { readonly job: string; readonly name: string };

/** 走査をする workflow と、その結果の検査。 */
export type Scan = {
  readonly workflow: string;
  /** 走査をしたときだけ動く step。 */
  readonly scan: Step;
  /** code scanning へ報告を送る step。 */
  readonly report: Step;
  /** code scanning が付ける検査の名前。 */
  readonly check: string;
};

/** run の中で、走査が動いたかと、報告を送ったか。 */
export type ScanSteps = { readonly scanned: boolean; readonly reported: boolean };

/** 使う GitHub の操作。読むだけで、読めない答えは投げる。 */
export type Source = {
  readonly candidate: (number: number) => Promise<Candidate>;
  readonly behind: (pull: PullRequest) => Promise<number>;
  readonly runs: (headSha: string) => Promise<readonly Run[]>;
  /** run 1 本。PR で始まった run でなければ null。 */
  readonly run: (id: number, headSha: string) => Promise<Run | null>;
  readonly checks: (sha: string) => Promise<readonly Check[]>;
  readonly statuses: (sha: string) => Promise<readonly Status[]>;
  readonly scanSteps: (runId: number, scan: Scan) => Promise<ScanSteps>;
  /** run の job。 */
  readonly jobs: (runId: number, attempt: number) => Promise<readonly FinishedJob[]>;
  /** 直前の commit から引き継いでよい検査。 */
  readonly inheritable: (subject: Subject) => Promise<readonly string[]>;
  /** 未解決の会話の数。 */
  readonly unresolved: (number: number) => Promise<number>;
};

/** 途中で変わり得るものを、1 回読んだ結果。 */
export type Reading = Candidate & {
  readonly behind: number;
  /** この PR だけにつながる run。 */
  readonly runs: readonly Run[];
  /** どの PR のものか決められない run。 */
  readonly unowned: readonly Run[];
  /** GitHub Actions の外の検査。 */
  readonly checks: readonly Check[];
  readonly statuses: readonly Status[];
  /** 終わっていない検査が残っているのに、一覧では終わっている run。 */
  readonly stale: readonly Run[];
  /** 未解決の会話の数。 */
  readonly unresolved: number;
};

/** 判定に使うものの全部。 */
export type Evidence = {
  readonly reading: Reading;
  /** 読み終えた後に、もう一度読んだ結果。 */
  readonly later: Reading;
  /** 走査が動いたのに、結果の検査が無いか、報告を送っていない道具。 */
  readonly unreported: readonly string[];
  /** 通った CI の run が、どれも、いまの base と合わせた木を調べたか。 */
  readonly judged: boolean;
  /** 走っていないのに、理由が無いか、直前の commit で通ったと確かめられない検査。 */
  readonly unconfirmed: readonly string[];
};

/**
 * 判定に使うものを読む。最後に、途中で変わり得るものをもう一度読む。
 *
 * @param source - GitHub の操作
 * @param number - PR の番号
 * @param scans - 走査をする workflow
 * @returns 判定に使うものの全部
 * @throws GitHub の答えを読めないとき
 */
export async function gather(
  source: Source,
  number: number,
  scans: readonly Scan[],
): Promise<Evidence> {
  const reading = await read(source, number);
  const unreported = await unreportedScans(source, reading, scans);
  const passed = reading.runs.filter(
    (run) => run.workflow === CI_WORKFLOW && run.state === "passed",
  );
  const results = await Promise.all(passed.map(({ id, attempt }) => source.jobs(id, attempt)));

  return {
    reading,
    unreported,
    judged: results.every(
      (jobs) =>
        absencesIn(jobs).inherited.length === 0 || isJudgedAgainst(jobs, reading.pull.base.sha),
    ),
    unconfirmed: await unconfirmedAbsences(source, reading, results),
    later: await read(source, number),
  };
}

/**
 * 途中で変わり得るものを 1 回読む。
 *
 * @remarks
 * GitHub の一覧は run を落とすことがある。検査が指していて一覧に無い run は、直接読む。
 *
 * @param source - GitHub の操作
 * @param number - PR の番号
 * @returns 読んだ結果
 * @throws GitHub の答えを読めないとき
 */
async function read(source: Source, number: number): Promise<Reading> {
  const { pull, mergeCommit } = await source.candidate(number);
  const head = pull.head.sha;
  const commits = mergeCommit === null ? [head] : [head, mergeCommit];
  const [behind, unresolved, listedRuns, checksByCommit, statuses] = await Promise.all([
    source.behind(pull),
    source.unresolved(number),
    source.runs(head),
    Promise.all(commits.map(source.checks)),
    Promise.all(commits.map(source.statuses)),
  ]);
  const checks = checksByCommit.flat();
  const known = new Set(listedRuns.map(({ id }) => id));
  const missing = new Set(
    checks.flatMap(({ runId }) => (runId === null || known.has(runId) ? [] : [runId])),
  );
  const direct = await Promise.all([...missing].map((id) => source.run(id, head)));
  const runs = [...listedRuns, ...direct.filter((run) => run !== null)].sort((a, b) => a.id - b.id);
  const { own } = runsOf(runs, number);
  const unfinished = new Set(
    checks.flatMap((check) => (isUnfinished(check) && check.runId !== null ? [check.runId] : [])),
  );

  return {
    pull,
    mergeCommit,
    behind,
    runs: own,
    unowned: runs.filter((run) => run.pullRequests.length !== 1),
    checks: checks.filter(({ runId }) => runId === null).sort((a, b) => a.id - b.id),
    statuses: statuses.flat(),
    stale: own.filter((run) => !isUnfinished(run) && unfinished.has(run.id)),
    unresolved,
  };
}

/**
 * 走査が動いたのに、結果の検査が無いか、報告を送っていない道具を探す。
 *
 * @remarks
 * 同じ head で走査をやり直しても、前の結果の検査は残る。検査があるだけでは、送ったことにならない。
 *
 * 終わっていない run と失敗した run は、それだけで不可になるので見ない。
 *
 * @param source - GitHub の操作
 * @param reading - 読んだ結果
 * @param scans - 走査をする workflow
 * @returns 道具の検査の名前
 * @throws run の job を読めないとき
 */
async function unreportedScans(
  source: Source,
  { runs, checks }: Reading,
  scans: readonly Scan[],
): Promise<readonly string[]> {
  const present = new Set(
    checks.filter(({ app }) => app === CODE_SCANNING_APP).map(({ name }) => name),
  );
  const targets = scans.flatMap((scan) =>
    runs
      .filter((run) => run.workflow === scan.workflow && run.state === "passed")
      .map((run) => ({ scan, run })),
  );
  const names = await Promise.all(
    targets.map(async ({ scan, run }) => {
      const { scanned, reported } = await source.scanSteps(run.id, scan);

      return scanned && !(reported && present.has(scan.check)) ? [scan.check] : [];
    }),
  );

  return [...new Set(names.flat())];
}

/**
 * 走らなかった検査のうち、走らなくてよいと確かめられないものを探す。
 *
 * @remarks
 * 引き継いだと書いたのは PR の実行なので、それを信じず、同じ決まりでもう一度確かめる。
 *
 * @param source - GitHub の操作
 * @param reading - 読んだ結果
 * @param results - 通った CI の run ごとの job
 * @returns 検査の id
 * @throws GitHub の答えを読めないとき
 */
async function unconfirmedAbsences(
  source: Source,
  { pull }: Reading,
  results: readonly (readonly FinishedJob[])[],
): Promise<readonly string[]> {
  const absences = results
    .filter((jobs) => jobs.some(({ name }) => name === ANSWERING_JOB))
    .map(absencesIn);
  const inherited = absences.flatMap((absence) => absence.inherited);
  const inheritable =
    inherited.length === 0
      ? []
      : await source.inheritable({
          head: pull.head.sha,
          base: pull.base.name,
          baseSha: pull.base.sha,
          pull: pull.number,
        });

  return [
    ...new Set([
      ...absences.flatMap((absence) => absence.unexplained),
      ...inherited.filter((id) => !inheritable.includes(id)),
    ]),
  ];
}

/**
 * PR と、試しの merge commit を読む。
 *
 * @param answer - GraphQL の答え
 * @returns 判定する PR
 * @throws PR が無いとき。知らない値があるとき
 */
export function readCandidate(answer: unknown): Candidate {
  const pull = readPullRequest(answer);
  const { potentialMergeCommit } = record(
    record(record(record(answer).data).repository).pullRequest,
  );
  if (potentialMergeCommit === null) return { pull, mergeCommit: null };

  return { pull, mergeCommit: sha(record(potentialMergeCommit).oid) };
}

/**
 * run 1 本を読む。
 *
 * @param answer - run の答え
 * @param headSha - その run のはずの head
 * @param runId - 頼んだ run の ID
 * @returns run。PR で始まった run でなければ null
 * @throws ほかの run か head のとき。知らない状態や結論があるとき
 */
export function readPullRequestRun(answer: unknown, headSha: string, runId: number): Run | null {
  return text(record(answer).event) === "pull_request" ? readRun(answer, headSha, runId) : null;
}

/**
 * コミットの検査の一覧を読む。
 *
 * @param pages - すべてのページの答え
 * @returns 検査の並び
 * @throws 件数が合わないとき。知らない状態や結論があるとき
 */
export function readChecks(pages: readonly unknown[]): readonly Check[] {
  return listed(pages, "check_runs").map((value) => {
    const check = record(value);
    const app = text(record(check.app).slug);

    return {
      id: count(check.id),
      app,
      name: text(check.name),
      state: runState(check),
      conclusion: check.conclusion === null ? null : text(check.conclusion),
      annotations: count(record(check.output).annotations_count),
      runId: app === ACTIONS_APP ? runIdIn(text(check.details_url)) : null,
    };
  });
}

/**
 * GitHub Actions の検査の URL から、run の ID を読む。
 *
 * @param url - 検査の URL
 * @returns run の ID
 * @throws run を指していないとき
 */
function runIdIn(url: string): number {
  const id = RUN_URL.exec(url)?.[1];
  if (id === undefined) throw unreadable("検査が run を指していません");

  return count(Number(id));
}

/**
 * コミットの commit status を読む。
 *
 * @remarks
 * まとめの状態は使わない。commit status が 1 つも無くても `pending` になる。
 *
 * @param answer - まとめた commit status の答え
 * @returns context ごとの最新
 * @throws 1 回の答えに全部が入っていないとき
 */
export function readStatuses(answer: unknown): readonly Status[] {
  const { statuses, total_count } = record(answer);
  const latest = list(statuses).map((value) => {
    const status = record(value);

    return { context: text(status.context), state: text(status.state) };
  });
  if (count(total_count) !== latest.length) throw unreadable("件数が合いません");

  return latest;
}

/**
 * run の中で走査が動いたかと、報告を送ったかを読む。
 *
 * @remarks
 * まだ始まっていない step には結論が無い。走査は動いたとみなし、報告は送っていないとみなす。
 *
 * @param pages - run の job の、すべてのページの答え
 * @param scan - 走査をする workflow
 * @returns 走査の step が飛ばされていないか。送る step が成功で終わったか
 * @throws job か step が無いとき
 */
export function readScanSteps(pages: readonly unknown[], { scan, report }: Scan): ScanSteps {
  const jobs = listed(pages, "jobs").map(record);

  return {
    scanned: conclusionOf(jobs, scan) !== SKIPPED,
    reported: conclusionOf(jobs, report) === SUCCESS,
  };
}

/**
 * step の結論を読む。
 *
 * @param jobs - run の job
 * @param step - 探す step
 * @returns step の結論。job が飛ばされていれば job の結論
 * @throws job か step が無いとき
 */
function conclusionOf(jobs: readonly ReturnType<typeof record>[], step: Step): unknown {
  const job = jobs.find(({ name }) => name === step.job);
  if (job === undefined) throw unreadable(`job の ${step.job} がありません`);
  if (job.conclusion === SKIPPED) return SKIPPED;
  const found = list(job.steps)
    .map(record)
    .find(({ name }) => name === step.name);
  if (found === undefined) throw unreadable(`${step.job} に、step の「${step.name}」がありません`);

  return found.conclusion;
}

/**
 * レビューの会話を 1 ページ読む。
 *
 * @param answer - GraphQL の答え
 * @returns 未解決の会話の数と、次のページの位置。最後のページなら null
 * @throws 会話の一覧を読めないとき
 */
export function readConversations(answer: unknown): {
  readonly unresolved: number;
  readonly next: string | null;
} {
  const pull = record(record(record(record(answer).data).repository).pullRequest);
  const { nodes, pageInfo } = record(pull.reviewThreads);
  const { hasNextPage, endCursor } = record(pageInfo);

  return {
    unresolved: list(nodes).filter((node) => !flag(record(node).isResolved)).length,
    next: flag(hasNextPage) ? text(endCursor) : null,
  };
}
