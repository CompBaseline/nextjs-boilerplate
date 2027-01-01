#!/usr/bin/env node

// 閉じた窓を、このリポジトリの issue トラッカーへ送出する入口。
//
//   closed-loop-send             送る
//   closed-loop-send --dry-run   集計を表示する。issue は投稿しない
//   closed-loop-send --status    送出候補と直近の失敗をローカルで表示する
//   closed-loop-send --no-summary モデルによる読解を省く
//
// 送出先は `.git` の remote から導く（[remote.ts](../remote.ts)）。**設定項目で宛先を持たない**
// —— このリポジトリが押している先そのものが、決定の言う issue トラッカーである
// （[README](../../README.md)）。
//
// issue に載せるのは集計と読解の結果。Claude Code の窓では、選んだ抜粋を手元の Claude CLI に渡して
// 読解する。投稿する本文を確かめられるよう、`--dry-run` でも同じ読解を行う。
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type Candidate, looksSecret, selectMaterial, withoutSecret } from "../candidates.js";
import {
  type DeliveryAction,
  type DeliveryFailure,
  deliveryAction,
  type FailureStage,
  type IssueMatches,
  isWindowId,
  listedIssue,
  matchIssues,
  parseCreateResponse,
  parseFailure,
} from "../delivery.js";
import { parseCodexFinding } from "../feedback-note.js";
import { issueTitle, renderIssueBody } from "../issue.js";
import { readIssuePages } from "../issue-pages.js";
import { marksReader } from "../marks-reader.js";
import {
  type ClosedLoopWindow,
  readableWindows,
  toWorktreePaths,
  unlistedNotice,
} from "../marks-store.js";
import { hasEntry, readRegularFile } from "../regular-file.js";
import {
  CHECKOUT_UNREADABLE,
  gitEnv,
  githubEnv,
  isCheckoutRoot,
  ORIGIN_RENAMED,
  ORIGIN_UNRESOLVED,
  originSlug,
  repositoryNameFrom,
} from "../remote.js";
import {
  occupantOf,
  parseSent,
  type RecordedFinding,
  type SentIndex,
  selectSendWindows,
  withSent,
} from "../sent-index.js";
import {
  buildPrompt,
  containsQuote,
  dropSecretSections,
  issueLabels,
  MODEL_ARGS,
  parseSummary,
  readingGap,
  type Summary,
} from "../summarize.js";
import { countEvents, declaredCalls } from "../transcript.js";
import { readWindowObservation } from "../window-observation.js";
import { parseWorkerFinding, renderWorkerObservation } from "../worker-feedback.js";
import { fetchWorkerObservations, findWorkerSink } from "../worker-issue.js";

/** 送出済みの索引（作業ツリー相対、追跡外）。 */
const INDEX_FILE = ".agents/private/closed-loop-sent.json";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

const DRY_RUN = process.argv.includes("--dry-run");
const STATUS = process.argv.includes("--status");
const retryIndex = process.argv.indexOf("--retry-unconfirmed");
const retryWindow = retryIndex < 0 ? undefined : process.argv[retryIndex + 1];
const BACKGROUND = process.argv.includes("--background");
const GITHUB_TIMEOUT_MS = 30_000;
const LOCK_STALE_MS = 30 * 60 * 1000;
const EMPTY_INDEX: SentIndex = { entries: [] };
const LAUNCH_FAILURE = "tmp/closed-loop/send-launch-failure";

type IndexState =
  | { readonly kind: "ready"; readonly index: SentIndex }
  | { readonly kind: "missing" | "corrupt"; readonly index: SentIndex };

class DeliveryError extends Error {
  readonly stage: FailureStage;

  constructor(stage: FailureStage) {
    super(stage);
    this.stage = stage;
  }
}

/** 起票先が、送出先と別の名前で答えたこと。 */
class RenamedError extends DeliveryError {
  readonly issue: number;

  constructor(issue: number) {
    super("create");
    this.issue = issue;
  }
}

/**
 * 外部のエラー内容を診断へ渡さず、失敗した段階だけを伝える。
 * @typeParam T - 操作の結果
 * @param stage - 操作に対応する診断用の分類
 * @param operation - 実行する操作
 * @returns 成功時の結果
 * @throws 操作が失敗したとき
 */
function atStage<T>(stage: FailureStage, operation: () => T): T {
  try {
    return operation();
  } catch {
    throw new DeliveryError(stage);
  }
}

/**
 * ファイルやプロセス操作のエラー分類を確認する。
 * @param error - 捕捉した値
 * @param code - 判定するシステムエラーコード
 * @returns 同じ分類なら真
 */
function errorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/**
 * 診断に出せる定型の分類を得る。
 * @param error - 捕捉した値
 * @returns 記録する送出段階
 */
function stageOf(error: unknown): FailureStage {
  return error instanceof DeliveryError ? error.stage : "prepare";
}

/** 読解を省く。モデルを呼べない環境と、呼びたくないときの両方に使う。 */
const NO_SUMMARY = process.argv.includes("--no-summary");

/** 読解の待ち時間。越えたら読解なしとして進む —— 送出を止めない。 */
const SUMMARY_TIMEOUT_MS = 180_000;

/**
 * 作業ツリーの根で git を走らせる。
 *
 * @param args - git に渡す引数
 * @param root - 作業ツリーのパス。省略時は、いま居る作業ツリー
 * @returns 標準出力の前後の空白を除いたもの
 * @throws git が失敗したとき
 */
function git(args: readonly string[], root = REPO_ROOT): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    env: gitEnv(process.env),
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/**
 * 索引と送出候補を共有する作業ツリーを得る。
 *
 * @returns 作業ツリーのパス
 * @throws Git から作業ツリーの集合を確定できないとき
 */
function workingTreeRoots(): readonly string[] {
  const roots = toWorktreePaths(git(["worktree", "list", "--porcelain", "-z"]));
  if (roots.length === 0) throw new DeliveryError("location");
  return roots;
}

/**
 * 作業ツリーが属するクローンの管理フォルダを得る。
 *
 * @param root - 作業ツリーのパス
 * @returns リンクを解いた絶対パス
 * @throws Git が場所を答えられないとき
 */
function commonDirectory(root: string): string {
  return fs.realpathSync(git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root));
}

/**
 * このクローンに属する作業ツリーの根か調べる。
 *
 * @param root - 登録されている作業ツリーのパス
 * @param common - このクローンの管理フォルダ
 * @returns 属すると確かめられたら真
 */
function belongsHere(root: string, common: string): boolean {
  try {
    return isCheckoutRoot((args) => git(args, root)) && commonDirectory(root) === common;
  } catch {
    return false;
  }
}

/** 共有索引を使う作業ツリーを、宛先で分けたもの。 */
type SharedRoots = {
  /** 宛先が同じ作業ツリーのパス。 */
  readonly sharing: readonly string[];
  /** 宛先が違う作業ツリーに残る、送出済みかもしれない窓の ID。読めなければ undefined。 */
  readonly left: readonly string[] | undefined;
  /** 登録はあるのに、作業ツリーとして読めない場所の数。 */
  readonly unseen: number;
};

/**
 * 作業ツリーを、いま居る作業ツリーと宛先が同じものと違うものに分ける。
 *
 * @remarks
 * `origin` は作業ツリーごとに変えられるので、ほかの作業ツリーの窓を、いま居る作業ツリーの宛先へ
 * 送れるとは限りません。送らずに残した窓の数は出力します。
 *
 * @param file - 共有索引のパス
 * @param slug - いま居る作業ツリーの宛先
 * @param index - 送出済みの索引
 * @returns 宛先が同じ作業ツリーと、違う作業ツリーに残る窓
 */
function splitByOrigin(file: string, slug: string, index: SentIndex): SharedRoots {
  const roots = atStage("location", workingTreeRoots);
  const common = atStage("location", () => commonDirectory(REPO_ROOT));
  const readable = roots.filter((root) => belongsHere(root, common));
  const sharing = readable.filter(
    (root) => originSlug((args) => git(args, root))?.toLowerCase() === slug.toLowerCase(),
  );
  const workerRoot = path.join(common, "closed-loop-workers", slug.toLowerCase());
  if (hasEntry(workerRoot)) sharing.push(workerRoot);
  const others = readable.filter((root) => !sharing.includes(root));
  const unseen = roots.length - readable.length;

  try {
    const { pending, unreadable, broken, unlisted } = pendingWindows(file, others, index);
    if (broken.length > 0 || unlisted > 0) throw new DeliveryError("prepare");

    if (pending.length > 0) {
      console.log(`宛先が違う作業ツリーの窓: ${pending.length} 件（送らずに残します）`);
    }

    return {
      sharing,
      left: [...pending.map(({ window }) => window), ...unreadable].map(({ id }) => id),
      unseen,
    };
  } catch {
    console.log("宛先が違う作業ツリーの窓: 件数を読めません（送らずに残します）");

    return { sharing, left: undefined, unseen };
  }
}

/**
 * 索引の置き場。窓が作業ツリーに散っても、索引は本体に 1 つだけ持つ。
 *
 * @returns 索引ファイルのパス
 * @throws ここが作業ツリーの根でないか、複数の作業ツリーで共有する場所を解決できないとき
 */
function indexFile(): string {
  if (!isCheckoutRoot((args) => git(args))) throw new DeliveryError("location");
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!path.isAbsolute(common)) throw new DeliveryError("location");
  return path.join(common, "..", INDEX_FILE);
}

/**
 * 索引の置き場を決め、できなければ確かめる設定を示す。
 *
 * @returns 索引ファイルのパス
 * @throws Git が作業ツリーを読めないとき
 */
function locateIndex(): string {
  try {
    return indexFile();
  } catch {
    console.error(CHECKOUT_UNREADABLE);
    throw new DeliveryError("location");
  }
}

/**
 * 送出済みの索引を読み、未作成と破損を区別する。
 *
 * @param file - 索引ファイルのパス
 * @returns 索引の状態と利用できる項目
 * @throws 存在する索引の読み取りに失敗したとき
 */
function readIndex(file: string): IndexState {
  let raw: string;
  try {
    raw = readRegularFile(file);
  } catch (error) {
    if (errorCode(error, "ENOENT") && !hasEntry(file)) {
      return { kind: "missing", index: EMPTY_INDEX };
    }
    throw new DeliveryError("index-read");
  }
  try {
    return { kind: "ready", index: parseSent(JSON.parse(raw)) };
  } catch {
    return { kind: "corrupt", index: EMPTY_INDEX };
  }
}

/**
 * 送出済みの索引を更新する。共有ロックを取得した送出処理が呼ぶ。
 *
 * @param file - 索引ファイルのパス
 * @param index - 書く索引
 * @throws 索引を更新できないとき
 */
function writeIndex(file: string, index: SentIndex): void {
  atStage("index-write", () => replaceFile(file, `${JSON.stringify(index, null, 2)}\n`));
}

/**
 * 読み手から途中の内容が見えないようファイルを置き換える。
 * @param file - 置換先
 * @param contents - 置換後の内容
 */
function replaceFile(file: string, contents: string): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, contents, { mode: 0o600, flag: "wx" });
  try {
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

/**
 * GitHub の読み取りを非対話で実行し、診断に外部出力を渡さない。
 * @param args - gh の読み取り引数
 * @returns 前後の空白を除いた標準出力
 * @throws GitHub の読み取りが失敗したとき
 */
function gh(args: readonly string[]): string {
  return execFileSync("gh", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: githubEnv(process.env),
    stdio: ["ignore", "pipe", "ignore"],
    timeout: GITHUB_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

/**
 * GitHub が使っている名前が、送出先と同じか確かめる。
 *
 * @remarks
 * 改名されたリポジトリは、古い名前でも読めます。そのまま照合すると、別の名前のリポジトリの Issue を、
 * 古い名前の宛先へ送った記録として保存しえます。
 *
 * @param slug - origin に由来する送出先
 * @throws 名前を問い合わせられないか、名前が違うとき
 */
function confirmName(slug: string): void {
  const name = atStage("lookup", () =>
    repositoryNameFrom(gh(["api", "--hostname", "github.com", "--method", "GET", `repos/${slug}`])),
  );

  if (name.toLowerCase() !== slug.toLowerCase()) {
    console.error(ORIGIN_RENAMED);
    throw new DeliveryError("location");
  }
}

/**
 * 既にある issue を、開いているものも閉じたものも最後まで読み、窓と照合する。
 *
 * @param slug - origin に由来する送出先
 * @returns 窓 ID と issue 番号の対応
 * @throws 一覧を最後まで読めないとき
 */
function lookUpIssues(slug: string): IssueMatches {
  return matchIssues(
    readIssuePages(
      {
        slug,
        size: 100,
        args: "states: [OPEN, CLOSED], orderBy: { field: CREATED_AT, direction: ASC }",
        fields: "number title body",
        issue: listedIssue,
      },
      gh,
    ),
  );
}

/**
 * 試行印を保存した窓の Issue を 1 件作成する。
 *
 * @param slug - 送出先の `owner/repo`
 * @param title - issue の題
 * @param body - issue の本文
 * @param labels - 付けるラベル
 * @returns 作成した番号、確定した拒否、結果不明、または別の名前のリポジトリに作られた番号
 */
function createIssue(slug: string, title: string, body: string, labels: readonly string[]) {
  const result = spawnSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "--method",
      "POST",
      "--include",
      "--input",
      "-",
      `repos/${slug}/issues`,
    ],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      input: JSON.stringify({ title, body, labels }),
      env: githubEnv(process.env),
      stdio: ["pipe", "pipe", "ignore"],
      timeout: GITHUB_TIMEOUT_MS,
      killSignal: "SIGKILL",
    },
  );
  return parseCreateResponse(result.stdout ?? "", slug);
}

/**
 * Claude CLI で読解する。呼べない・失敗した・時間切れなら `undefined`。
 *
 * @remarks
 * **リポジトリの外で走らせます。**中で走らせると `SessionEnd` のフックが発火して
 * **いま観測している窓が閉じられ**、1 つの作業が 2 窓に割れます。
 *
 * 問いは標準入力で渡します。引数に置くと、抜粋が同じ機械のプロセス一覧から読めます。
 *
 * stderr は捨てます。設定の警告などが混ざると本文の解析が壊れ、**読解の成否と関係の無い出力で
 * 節が欠けます**。
 *
 * @param prompt - 読解を求める問い
 * @param candidates - 渡した候補。逐語の検査に使う
 * @returns 読み分けた読解。呼べない・失敗した・時間切れなら `undefined`
 */
function readWithModel(prompt: string, candidates: readonly Candidate[]): Summary | undefined {
  try {
    const output = execFileSync("claude", MODEL_ARGS, {
      cwd: os.tmpdir(),
      encoding: "utf8",
      input: prompt,
      stdio: ["pipe", "pipe", "ignore"],
      timeout: SUMMARY_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });

    return parseSummary(output, candidates);
  } catch {
    return undefined;
  }
}

/**
 * コミット済みのスキルの名前を集める。
 * @returns スキルの名前。Git から読めなければ空
 */
function declaredSkills(): ReadonlySet<string> {
  try {
    const tracked = git(["ls-tree", "-r", "--name-only", "HEAD", "--", ".claude/skills"]);
    return new Set(
      Array.from(tracked.matchAll(/^\.claude\/skills\/([\w-]+)\/SKILL\.md$/gm), ([file]) =>
        path.basename(path.dirname(file)),
      ),
    );
  } catch {
    return new Set();
  }
}

/**
 * 観測窓に対応する Issue の送出内容を組み立てる。
 * @param candidate - 送出対象の窓と候補判定で取得済みの観測または保存所見
 * @returns タイトル、本文、所見の状態と、あれば所見
 * @throws 組み立てた題か本文に、秘密らしい形があるとき
 */
function prepareIssue({ window, measured, finding }: SendCandidate) {
  const { observation: measuredValues, claudeEvents } = measured ?? readWindowObservation(window);
  const observation = {
    ...measuredValues,
    ...(window.codex === undefined && window.worker?.pr != null ? { pr: window.worker.pr } : {}),
    skills: declaredCalls(countEvents(claudeEvents).commands, declaredSkills()),
  };
  const noSummary = NO_SUMMARY || window.codex !== undefined || window.worker !== undefined;
  const candidates = noSummary ? [] : selectMaterial(claudeEvents);
  const saved = NO_SUMMARY ? undefined : finding;
  const summary =
    saved ??
    workerSummary(window, claudeEvents) ??
    (candidates.length === 0
      ? undefined
      : readWithModel(buildPrompt(observation, candidates), candidates));
  const gap = saved ? "保存済みの所見" : readingGap(summary, candidates.length > 0, noSummary);
  const title = issueTitle(window);
  const body = renderIssueBody(window, observation, summary, gap);
  if ([title, body].some(looksSecret)) throw new DeliveryError("prepare");
  return { title, body, gap, summary };
}

/**
 * 担当窓の所見を送出直前に再確認する。
 * @param window - 担当窓とローカルの所見
 * @param events - 逐語と照合するための記録
 * @returns そのまま公開できる所見。無ければ計測コメントへ回す
 */
function workerSummary(
  window: ClosedLoopWindow,
  events: ReturnType<typeof readWindowObservation>["claudeEvents"],
): Summary | undefined {
  const note = window.worker?.note;
  if (NO_SUMMARY || note == null) return undefined;
  const summary = parseWorkerFinding(note);
  if (summary === undefined) return undefined;
  const checked = dropSecretSections(summary.sections, selectMaterial(events));
  return checked.dropped.length === 0 ? summary : undefined;
}

/**
 * 試行印を残してから、専用 Issue に計測コメントを送出する。
 * @param file - 共有送出索引
 * @param slug - 照合済みの送出先リポジトリ
 * @param issue - 一意に確認した専用 Issue の番号
 * @param candidate - 送出する担当窓
 * @returns 投稿確認済みの専用 Issue の番号
 * @throws 宛先や投稿結果を確認できないとき
 */
function postWorkerObservation(
  file: string,
  slug: string,
  issue: number,
  candidate: SendCandidate,
): number {
  const sink = findWorkerSink(slug, gh);
  if (sink.kind !== "found" || sink.issue !== issue) throw new DeliveryError("lookup");
  const { window, measured } = candidate;
  const { observation } = measured ?? readWindowObservation(window);
  const body = renderWorkerObservation(observation);
  ensureAttempt(file, window.id);
  const commentsEndpoint = ["repos", slug, "issues", String(issue), "comments"].join("/");
  const association = gh([
    "api",
    "--hostname",
    "github.com",
    "--method",
    "POST",
    "--jq",
    ".author_association",
    "-f",
    "body=" + body,
    commentsEndpoint,
  ]);

  if (!["OWNER", "MEMBER", "COLLABORATOR"].includes(association)) {
    throw new DeliveryError("create");
  }
  return issue;
}

type SendCandidate = {
  readonly window: ClosedLoopWindow;
  readonly measured?: ReturnType<typeof readWindowObservation>;
  readonly finding?: Summary;
};

type PlannedDelivery = SendCandidate & {
  readonly action: DeliveryAction;
};

/**
 * 送出可能な候補を表示する。GitHub との照合や送出状態の更新は行わない。
 * @param file - 共有索引のパス
 * @param slug - 表示する送出先
 * @param state - 共有索引の読み取り結果
 * @param pending - 表示する窓の候補
 * @throws 索引が破損していて候補を確定できない場合
 */
function previewDelivery(
  file: string,
  slug: string,
  state: IndexState,
  pending: readonly SendCandidate[],
): void {
  if (state.kind === "corrupt") throw new DeliveryError("index-corrupt");
  console.log(`送出先: ${withoutSecret(slug)} / ローカル未送出候補: ${pending.length} 件`);
  for (const candidate of pending) {
    if (hasAttempt(file, candidate.window.id)) continue;
    if (candidate.window.worker !== undefined) {
      const measured = candidate.measured ?? readWindowObservation(candidate.window);
      if (workerSummary(candidate.window, measured.claudeEvents) === undefined) {
        console.log(renderWorkerObservation(measured.observation));
        continue;
      }
    }
    const { title, body, gap } = prepareIssue(candidate);
    console.log(`\n--- ${title}  [${gap}]`);
    console.log(body);
  }
}

/**
 * 起票前に試行印を作り、作成済みと確認できた Issue の番号を取得する。
 * @param file - 共有索引のパス
 * @param slug - 送出先の GitHub リポジトリ
 * @param candidate - 起票する閉じた窓と取得済みの観測
 * @returns 作成済みの Issue 番号
 * @throws 起票の準備に失敗したか、起票結果を確認できない場合
 */
function createWindowIssue(file: string, slug: string, candidate: SendCandidate): number {
  const { window } = candidate;
  const { title, body, summary } = atStage("prepare", () => prepareIssue(candidate));
  ensureAttempt(file, window.id);
  const created = atStage("create", () => createIssue(slug, title, body, issueLabels(summary)));
  if (created.kind === "rejected") {
    atStage("attempt-write", () => fs.rmSync(attemptPath(file, window.id)));
    throw new DeliveryError("create-rejected");
  }
  if (created.kind === "renamed") throw new RenamedError(created.issue);
  if (created.kind !== "created") throw new DeliveryError("create");
  return created.issue;
}

/**
 * 保留以外の窓を送出し、照合済みの窓は既存の起票先を使う。
 * @param file - 共有索引のパス
 * @param slug - 送出先の GitHub リポジトリ
 * @param candidate - 送出対象の窓と取得済みの観測
 * @param action - 窓を送出または復元する方針
 * @returns 送出先の Issue 番号
 * @throws 送出結果を確認できないとき
 */
function sendPlannedWindow(
  file: string,
  slug: string,
  candidate: SendCandidate,
  action: Exclude<DeliveryAction, { kind: "hold" }>,
): number {
  if (action.kind === "recover") return action.issue;
  if (action.kind === "worker-comment")
    return postWorkerObservation(file, slug, action.issue, candidate);
  return createWindowIssue(file, slug, candidate);
}

/**
 * 送出先を確認できた窓を共有索引に保存する。
 * @param file - 共有索引のパス
 * @param index - 更新前の共有索引
 * @param repository - 正規化した送出先リポジトリ
 * @param candidate - 窓と送出方針
 * @param issue - 確認できた送出先の Issue 番号
 * @returns 保存済みの共有索引
 * @throws 索引を保存できないとき
 */
function saveSentWindow(
  file: string,
  index: SentIndex,
  repository: string,
  candidate: PlannedDelivery,
  issue: number,
): SentIndex {
  const { window, action } = candidate;
  const workerObservation =
    action.kind === "worker-comment" || (action.kind === "recover" && action.workerObservation)
      ? { workerObservation: true as const }
      : {};
  const next = withSent(index, {
    repository,
    windowId: window.id,
    issue,
    sentAt: now(),
    ...workerObservation,
  });
  writeIndex(file, next);
  return next;
}

/**
 * 照合の結果に従って送出し、保存済みの窓だけ試行印を外す。
 *
 * @remarks
 * 起票先が別の名前で答えたら、その窓の試行印を残し、残りの窓へ進みません。
 *
 * @param file - 共有索引のパス
 * @param slug - 送出先の GitHub リポジトリ
 * @param actions - 各窓の照合結果と送出方針
 * @param indexToSave - 更新する索引。破損からの復元分を保存済みの場合は null
 * @returns 保留や失敗なくすべて処理できた場合は真
 */
function sendPlannedWindows(
  file: string,
  slug: string,
  actions: readonly PlannedDelivery[],
  indexToSave: SentIndex | null,
): boolean {
  const repository = slug.toLowerCase();
  let index = indexToSave;
  let success = true;
  for (const candidate of actions) {
    const { window, action } = candidate;
    if (action.kind === "hold") {
      console.error(`送出は確認待ちです: ${window.id}${holdReason(file, window.id)}`);
      success = false;
      continue;
    }
    try {
      const issue = sendPlannedWindow(file, slug, candidate, action);
      if (index !== null) index = saveSentWindow(file, index, repository, candidate, issue);
      atStage("attempt-write", () => fs.rmSync(attemptPath(file, window.id), { force: true }));
      console.log(`  ${window.id} → #${issue}`);
    } catch (error) {
      recordFailure(file, stageOf(error));
      if (error instanceof RenamedError) {
        console.error(
          `${ORIGIN_RENAMED}。残りの窓は送っていません。作った issue: #${error.issue}（${window.id}）`,
        );
        return false;
      }
      success = false;
    }
  }
  return success;
}

/**
 * 索引を作り直す前に、送出済みか確かめられない窓を確認待ちにする。
 *
 * @param file - 送出済みインデックスのパス
 * @param unconfirmed - ほかの origin の作業ツリーにある窓、読めない作業ツリーの数、記録を読めない窓
 * @throws 確かめられない窓を挙げきれないとき
 */
function holdUnconfirmed(
  file: string,
  {
    left,
    unseen,
    unreadable,
  }: Pick<SharedRoots, "left" | "unseen"> & { readonly unreadable: readonly { id: string }[] },
): void {
  if (unseen > 0) {
    console.error(
      `登録されている作業ツリーのうち ${unseen} つを、作業ツリーとして読めないので、索引を作り直さずに止まりました。別の場所や外付けのディスクにあるなら、見えるようにしてからもう一度送ってください。どれも使わないと git worktree list で確かめた場合だけ、git worktree prune で登録を外せます`,
    );
    throw new DeliveryError("index-corrupt");
  }
  if (left === undefined) throw new DeliveryError("index-corrupt");

  const held = [...left, ...unreadable.map(({ id }) => id)];
  holdForRebuild(file, held, INDEX_REBUILT);
  if (held.length > 0) {
    console.error(`送出済みか確かめられないので、確認待ちにしました: ${held.join(" ")}`);
  }
}

/**
 * 窓 1 つの扱いを決める。
 *
 * @param file - 送出済みインデックスのパス
 * @param id - 打刻の窓 ID
 * @param known - 公開済みの issue、送出先、送出索引
 * @returns 扱い。照合した issue がほかの窓のものなら保留
 */
function plannedAction(
  file: string,
  id: string,
  {
    matches,
    repository,
    state,
  }: {
    readonly matches: IssueMatches;
    readonly repository: string;
    readonly state: IndexState;
  },
): DeliveryAction {
  const action = deliveryAction(id, matches, state.kind === "corrupt" || hasAttempt(file, id));
  if (action.kind !== "recover") return action;

  const owner = occupantOf(state.index, { repository, issue: action.issue });

  return owner === undefined || owner === id ? action : { kind: "hold" };
}

/**
 * GitHub の既存記録と照合し、対象の窓ごとに送出方針を選ぶ。
 * @param file - 共有索引のパス
 * @param slug - 送出先の GitHub リポジトリ
 * @param state - 現在の共有索引とその読取状態
 * @param selected - 送出対象の窓
 * @returns 対象の窓ごとの送出方針
 * @throws 既存 Issue の照合を完了できないとき
 */
function planWindows(
  file: string,
  slug: string,
  state: IndexState,
  selected: readonly SendCandidate[],
): readonly PlannedDelivery[] {
  const matches = atStage("lookup", () => lookUpIssues(slug));
  const repository = slug.toLowerCase();
  const hasWorker = selected.some(({ window }) => window.worker !== undefined);
  const sink = hasWorker ? findWorkerSink(slug, gh) : { kind: "missing" as const };
  const comments = new Set<string>();
  let commentsVerified = false;
  if (sink.kind === "found") {
    try {
      for (const { windowId } of fetchWorkerObservations(slug, sink.issue, gh))
        comments.add(windowId);
      commentsVerified = true;
    } catch {
      console.error("担当窓の既存コメントを確認できません");
    }
  }

  return selected.map((candidate) => {
    const { window } = candidate;
    const normal = plannedAction(file, window.id, { matches, repository, state });
    if (window.worker === undefined) return { ...candidate, action: normal };
    if (comments.has(window.id) && sink.kind === "found") {
      const action: DeliveryAction =
        normal.kind === "recover"
          ? { kind: "hold" }
          : { kind: "recover", issue: sink.issue, workerObservation: true };
      return { ...candidate, action };
    }
    if (normal.kind === "recover") return { ...candidate, action: normal };

    const measured = candidate.measured ?? readWindowObservation(window);
    const explicitRetry =
      retryWindow === window.id &&
      commentsVerified &&
      state.kind !== "corrupt" &&
      !matches.conflicts.has(window.id) &&
      !matches.numbers.has(window.id);
    if (normal.kind === "hold" && !explicitRetry) return { ...candidate, action: normal };
    if (workerSummary(window, measured.claudeEvents) !== undefined) {
      return { ...candidate, measured, action: { kind: "create" } };
    }
    if (sink.kind !== "found" || !commentsVerified) {
      console.error("担当窓 " + window.id + ": 専用 Issue または既存コメントを確認できません");
      return { ...candidate, measured, action: { kind: "hold" } };
    }
    return { ...candidate, measured, action: { kind: "worker-comment", issue: sink.issue } };
  });
}

/**
 * 破損した索引を復元し、窓ごとの照合結果に従って送出する。
 * @param file - 共有索引のパス
 * @param slug - 送出先の GitHub リポジトリ
 * @param state - 現在の共有索引とその読取状態
 * @param actions - 窓ごとの送出方針
 * @returns 保留や送出失敗がなければ真
 * @throws 送出前に索引や試行印を保存できないとき
 */
function finishDelivery(
  file: string,
  slug: string,
  state: IndexState,
  actions: readonly PlannedDelivery[],
): boolean {
  if (state.kind === "corrupt") {
    const held = actions
      .filter(({ action }) => action.kind === "hold")
      .map(({ window }) => window.id);
    const repository = slug.toLowerCase();
    holdForRebuild(file, held);
    const recovered = actions.reduce((index, { window, action }) => {
      if (action.kind !== "recover") return index;
      return withSent(index, {
        repository,
        windowId: window.id,
        issue: action.issue,
        ...(action.workerObservation === true ? { workerObservation: true } : {}),
        sentAt: now(),
      });
    }, state.index);
    writeIndex(file, recovered);
    return sendPlannedWindows(file, slug, actions, null);
  }

  for (const { window, action } of actions) {
    if (action.kind === "hold" && window.worker === undefined) ensureAttempt(file, window.id);
  }

  return sendPlannedWindows(file, slug, actions, state.index);
}

/**
 * 未送出の閉じた窓を issue として立て、索引に記録する。
 *
 * @param file - 送出済みインデックスのパス
 * @returns すべての窓を処理できれば真
 * @throws 一覧や索引を安全に照合できないなど、送出全体を止めるとき
 */
function deliver(file: string): boolean {
  const slug = originSlug((args) => git(args));
  if (slug === null) {
    console.error(ORIGIN_UNRESOLVED);
    throw new DeliveryError("location");
  }
  const state = readIndex(file);
  const { sharing: roots, left, unseen } = splitByOrigin(file, slug, state.index);
  const { pending, exclusions, unreadable, unreadableNotes, broken, unlisted } = pendingWindows(
    file,
    roots,
    state.index,
  );
  const unread = broken.length > 0 || unlisted > 0 || unreadableNotes > 0;
  console.log(exclusions);
  if (broken.length > 0) {
    console.error(`打刻を読めない窓は送らずに残します: ${broken.map(withoutSecret).join(" ")}`);
  }

  if (unlisted > 0) console.error(unlistedNotice(unlisted));

  if (DRY_RUN) {
    previewDelivery(file, slug, state, pending);
    return true;
  }

  if (unread) recordFailure(file, "prepare");

  const selected =
    retryWindow === undefined ? pending : pending.filter(({ window }) => window.id === retryWindow);
  if (
    retryIndex >= 0 &&
    (retryWindow === undefined ||
      !isWindowId(retryWindow) ||
      selected.length !== 1 ||
      selected[0]?.window.worker === undefined)
  ) {
    console.error("保留中の担当窓 ID を1件指定してください");
    return false;
  }
  if (selected.length === 0 && state.kind !== "corrupt") {
    console.log("送る窓はありません");
    return !unread;
  }

  confirmName(slug);

  if (state.kind === "corrupt") {
    recordFailure(file, "index-corrupt");
    if (unread) throw new DeliveryError("index-corrupt");
    holdUnconfirmed(file, { left, unseen, unreadable });
  }
  const actions = planWindows(file, slug, state, selected);
  return finishDelivery(file, slug, state, actions) && !unread;
}

/**
 * ローカルの送出記録と同じ単位で現在時刻を得る。
 * @returns epoch 秒
 */
function now(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * 作業ツリーをまたいで候補を選び、窓 ID ごとにまとめる。
 * @param file - 試行印に対応する共有索引のパス
 * @param roots - 共有索引を使う作業ツリー
 * @param index - 利用できる送出索引
 * @returns 送出・照合の候補、理由ごとの対象外件数、記録を読めない窓、打刻を読めない窓の ID
 */
function pendingWindows(file: string, roots: readonly string[], index: SentIndex) {
  const { windows, broken, unlisted } = readableWindows(roots, marksReader);
  const { pending, excluded, unreadable } = selectSendWindows(
    windows,
    index,
    readWindowObservation,
    ({ id }) => hasAttempt(file, id),
    recordedFinding,
  );
  const candidates = new Map<string, SendCandidate>(
    pending.map((candidate) => [candidate.window.id, candidate]),
  );
  const exclusions =
    `送出対象外: 送出済み ${excluded.sent} 件 / 開いている窓 ${excluded.open} 件` +
    ` / 段階打刻なし・失敗と中断は観測上0件 ${excluded.noStumble} 件` +
    ` / 段階打刻なし・観測不足 ${excluded.unmeasured} 件` +
    ` / Codex の所見なし ${excluded.missing} 件 / 起票条件を満たさない所見 ${excluded.invalid} 件` +
    ` / 読めない所見 ${excluded.unreadable} 件`;
  return {
    pending: [...candidates.values()],
    exclusions,
    unreadable,
    unreadableNotes: excluded.unreadable,
    broken,
    unlisted,
  };
}

/**
 * 保存所見が無い状態、起票条件を満たさない状態、読み取れない状態を分ける。
 * @param window - 所見の置き場を特定する作業窓
 * @returns Codex の保存所見の判定。別のクライアントなら undefined
 */
function recordedFinding(
  window: ClosedLoopWindow,
): RecordedFinding<ReturnType<typeof readWindowObservation>> | undefined {
  const { codex, id } = window;
  if (codex === undefined) return undefined;
  try {
    const note = marksReader.readMark(codex.root, id, "feedbackNote");
    if (note === null) return { kind: "missing" };
    const summary = parseCodexFinding(note);
    if (summary === undefined) return { kind: "invalid" };

    const sections = Object.values(summary.sections);
    let quoted = false;
    let checkedText = false;
    const measured = readWindowObservation(window, (text) => {
      if (text.trim() === "") return;
      checkedText = true;
      quoted ||= sections.some((section) => containsQuote(section, [{ text }], 10));
    });
    if (!measured.hasMaterial || !checkedText) return { kind: "unreadable" };
    return quoted ? { kind: "invalid" } : { kind: "ready", summary, measured };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * 窓の試行印は索引と別に保つ。索引が壊れても不明な投稿結果を忘れないため。
 * @param file - 共有索引のパス
 * @param id - 打刻の窓 ID
 * @returns 試行印を置く場所
 */
function attemptPath(file: string, id: string): string {
  if (!isWindowId(id)) throw new DeliveryError("prepare");
  return path.join(`${file}.attempts`, id);
}

/**
 * 窓を自動で再投稿する前に確認が必要か調べる。
 * @param file - 共有索引のパス
 * @param id - 打刻の窓 ID
 * @returns 試行印が残っているなら真
 */
function hasAttempt(file: string, id: string): boolean {
  return hasEntry(attemptPath(file, id));
}

/**
 * Issue を作る前に、投稿結果が不明になり得ることを記録する。
 * @param file - 共有索引のパス
 * @param id - 打刻の窓 ID
 * @param reason - 試行印に書き添える、保留にした理由
 * @throws 新しい試行印を保存できないとき
 */
function startAttempt(file: string, id: string, reason = ""): void {
  atStage("attempt-write", () => {
    fs.mkdirSync(`${file}.attempts`, { recursive: true, mode: 0o700 });
    fs.writeFileSync(attemptPath(file, id), `${now()}\n${reason}`, {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
  });
}

/**
 * 照合で確認できない窓を次回以降も保留する。
 * @param file - 共有索引のパス
 * @param id - 打刻の窓 ID
 * @param reason - 試行印に書き添える、保留にした理由
 */
function ensureAttempt(file: string, id: string, reason = ""): void {
  if (!hasAttempt(file, id)) startAttempt(file, id, reason);
}

/** 索引を作り直したときに保留にした窓の試行印へ書き添える理由。 */
const INDEX_REBUILT = "index-rebuilt\n";

/**
 * 索引を作り直したときに保留にした窓なら、その理由と外し方を示す。
 * @param file - 共有索引のパス
 * @param id - 打刻の窓 ID
 * @returns 窓の ID に続ける文。ほかの理由の保留なら空
 */
function holdReason(file: string, id: string): string {
  try {
    return readRegularFile(attemptPath(file, id)).endsWith(INDEX_REBUILT)
      ? `（索引を作り直したときに、送出済みかを確かめられなかった窓です。issue が無いと確かめたら、共有索引の .attempts にある ${id} の印を消してください）`
      : "";
  } catch {
    return "（保留の印を読めません）";
  }
}

/**
 * 送出済みかを確かめられない窓を、索引を作り直す前に保留にする。
 *
 * @remarks
 * 作り直した索引には、いまの宛先で見つかった窓だけが載ります。ほかの宛先へ送った記録は戻らないので、
 * 保留にしておかないと、送出済みの窓をもう一度送りえます。記録を読めない窓も、送った後に読めなくなった
 * だけかもしれないので含めます。読めない印は保留の根拠にならないので、索引に触れる前に止まります。
 *
 * @param file - 共有索引のパス
 * @param ids - 保留にする窓の ID
 * @param reason - 新しい試行印に書き添える、保留にした理由
 * @throws 印を保存できないか、すでにある印を読めないとき
 */
function holdForRebuild(file: string, ids: readonly string[], reason = ""): void {
  for (const id of ids.filter(isWindowId)) {
    ensureAttempt(file, id, reason);
    try {
      readRegularFile(attemptPath(file, id));
    } catch {
      console.error(`保留の印を読めないので、索引を作り直さずに止まりました: ${id}`);
      throw new DeliveryError("index-corrupt");
    }
  }
}

/**
 * 既知の失敗段階と時刻だけを保存する。
 * @param file - 共有索引のパス
 * @param stage - 外部出力を含まない診断分類
 */
function recordFailure(file: string, stage: FailureStage): void {
  try {
    replaceFile(`${file}.failure`, `${now()} ${stage}\n`);
  } catch {
    console.error("送出失敗の診断を保存できませんでした");
  }
  console.error(`送出失敗: ${stage}`);
}

/**
 * 共有の送出診断と作業ツリーごとの起動診断を時刻で揃える。
 * @param files - ローカル診断ファイルの候補
 * @returns 読めた中で直近の失敗と、読めない記録の数
 */
function latestFailure(files: readonly string[]) {
  let latest: DeliveryFailure | undefined;
  let unreadable = 0;
  for (const file of files) {
    try {
      const current = parseFailure(readRegularFile(file));
      if (current !== undefined && (latest === undefined || current.at > latest.at))
        latest = current;
    } catch {
      if (hasEntry(file)) unreadable += 1;
    }
  }
  return { latest, unreadable };
}

/**
 * 通信や状態の変更をせずローカル診断を表示する。
 * @param file - 共有索引のパス
 */
function showStatus(file: string): void {
  const roots = atStage("location", workingTreeRoots);
  const { latest: failure, unreadable } = latestFailure([
    `${file}.failure`,
    ...roots.map((root) => path.join(root, LAUNCH_FAILURE)),
  ]);
  const failureText = failure === undefined ? "記録なし" : `${failure.stage} / epoch ${failure.at}`;
  console.log(`直近の送出失敗: ${failureText}`);
  if (unreadable > 0) {
    console.log(`読めない失敗の記録: ${unreadable} 件`);
    process.exitCode = 1;
  }
  try {
    const state = readIndex(file);
    const slug = originSlug((args) => git(args));
    const sending = slug === null ? roots : splitByOrigin(file, slug, state.index).sharing;
    const { pending, exclusions, broken, unlisted } = pendingWindows(file, sending, state.index);
    console.log(exclusions);
    if (broken.length > 0) console.log(`打刻を読めない窓: ${broken.length} 件`);
    if (unlisted > 0) console.log(unlistedNotice(unlisted));
    const holds =
      state.kind === "corrupt"
        ? pending.length
        : pending.filter(({ window }) => hasAttempt(file, window.id)).length;
    if (state.kind === "corrupt") {
      console.log(`未送出: 不明（索引破損、照合が必要な候補: ${pending.length} 件）`);
    } else {
      console.log(
        `未送出候補: ${pending.length} 件（要確認: ${holds} 件 / 再試行候補: ${pending.length - holds} 件）`,
      );
    }
  } catch (error) {
    console.log(`未送出: 不明（${stageOf(error)}）`);
    process.exitCode = 1;
  }
}

/**
 * 送出済みインデックスを共有するプロセスを排他する。
 * @param directory - インデックスと同じ場所のロックディレクトリ
 * @param owner - 所有者の PID と実行ごとの識別子
 * @returns ロックを取得できた場合は true
 */
function makeLock(directory: string, owner: string): boolean {
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (errorCode(error, "EEXIST")) return false;
    throw error;
  }
  const ownerPath = path.join(directory, "owner");
  try {
    fs.writeFileSync(ownerPath, owner, { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    fs.rmSync(ownerPath, { force: true });
    fs.rmdirSync(directory);
    throw error;
  }
}

/**
 * 旧版の所有者なしロック、または停止した所有者のロックを回収できるか確認する。
 * @param directory - 送出ロックのディレクトリ
 * @returns 古く、生存中の所有者を確認できない場合は真
 * @throws 所有者の記録があるのに読めないとき
 */
function staleLock(directory: string): boolean {
  if (Date.now() - fs.statSync(directory).mtimeMs < LOCK_STALE_MS) return false;
  let owner: string;
  try {
    owner = readRegularFile(path.join(directory, "owner"));
  } catch (error) {
    if (!errorCode(error, "ENOENT")) throw error;
    if (hasEntry(path.join(directory, "owner"))) throw new DeliveryError("lock");
    return true;
  }
  return owner === "" || ownerExited(owner);
}

/**
 * 所有者が既に終了したことを確認する。
 * @param owner - PID と実行ごとの識別子
 * @returns PID の不在が確かなら真
 */
function ownerExited(owner: string): boolean {
  const pid = Number(owner.split(":")[0]);
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return errorCode(error, "ESRCH");
  }
}

/**
 * 停止したロック回収者の印を引き継げるよう、所有者印ごと回収用ロックを取得する。
 * @param directory - ロックの回収を直列化する場所
 * @param owner - PID と実行ごとの識別子
 * @returns 回収用ロックを取得できれば真
 */
function enterReclamation(directory: string, owner: string): boolean {
  const prepared = fs.mkdtempSync(`${directory}.candidate-`);
  try {
    fs.writeFileSync(path.join(prepared, owner), "");
    const claim = () => {
      try {
        fs.renameSync(prepared, directory);
        return true;
      } catch (error) {
        if (errorCode(error, "EEXIST") || errorCode(error, "ENOTEMPTY")) return false;
        throw error;
      }
    };
    if (claim()) return true;
    try {
      const owners = fs.readdirSync(directory);
      const previous = owners[0];
      if (owners.length !== 1 || previous === undefined || !ownerExited(previous)) return false;
      fs.unlinkSync(path.join(directory, previous));
      return claim();
    } catch (error) {
      if (errorCode(error, "ENOENT")) return claim();
      throw error;
    }
  } finally {
    fs.rmSync(prepared, { recursive: true, force: true });
  }
}

/**
 * 他の回収者の印を残して、自分の回収用ロックだけを解放する。
 * @param directory - ロックの回収を直列化する場所
 * @param owner - 自分の所有者印
 */
function leaveReclamation(directory: string, owner: string): void {
  fs.unlinkSync(path.join(directory, owner));
  try {
    fs.rmdirSync(directory);
  } catch (error) {
    if (!errorCode(error, "ENOENT") && !errorCode(error, "ENOTEMPTY")) throw error;
  }
}

/**
 * 共有索引の送出ロックを、他の送出処理を待たずに取得する。
 * @param directory - 共有索引に隣接する送出ロックの場所
 * @param owner - PID と実行ごとの識別子
 * @returns 送出ロックを取得できれば真
 */
function acquireSendLock(directory: string, owner: string): boolean {
  const reclamation = `${directory}.reclaim`;
  if (!enterReclamation(reclamation, owner)) return false;
  try {
    if (makeLock(directory, owner)) return true;
    if (!staleLock(directory)) return false;
    fs.rmSync(path.join(directory, "owner"), { force: true });
    fs.rmdirSync(directory);
    return makeLock(directory, owner);
  } catch (error) {
    if (errorCode(error, "ENOENT")) return makeLock(directory, owner);
    throw error;
  } finally {
    leaveReclamation(reclamation, owner);
  }
}

/**
 * 送出済みインデックスのロックを管理して送出を起動する。
 */
function main(): void {
  const file = locateIndex();
  if (STATUS) {
    showStatus(file);
    return;
  }
  if (DRY_RUN) {
    deliver(file);
    return;
  }
  atStage("index-write", () => fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }));
  const lock = `${file}.lock`;
  const owner = `${process.pid}:${randomUUID()}`;
  if (!atStage("lock", () => acquireSendLock(lock, owner))) {
    console.log("送出は別の処理で実行中です");
    return;
  }
  try {
    if (!deliver(file)) process.exitCode = BACKGROUND ? 10 : 1;
  } catch (error) {
    recordFailure(file, stageOf(error));
    process.exitCode = BACKGROUND ? 10 : 1;
  } finally {
    const ownerPath = path.join(lock, "owner");
    atStage("lock", () => {
      if (readRegularFile(ownerPath) === owner) {
        fs.unlinkSync(ownerPath);
        fs.rmdirSync(lock);
      }
    });
  }
}

/* istanbul ignore next -- CLI entry。起動経路は make closed-loop-send が実地で通す。 */
try {
  main();
} catch (error) {
  console.error(`送出失敗: ${stageOf(error)}`);
  process.exitCode = 1;
}
