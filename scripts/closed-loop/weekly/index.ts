#!/usr/bin/env node

// 送出された所見を期間ぶん集め、順位を付け、着地した改善を測り直す入口。
//
//   closed-loop-weekly                            直前に終わった月曜から日曜（JST）
//   closed-loop-weekly --from A --to B            期間を指定する
//   closed-loop-weekly --event                    期間を GitHub Actions のイベントから読む
//   closed-loop-weekly --consolidate              関心へ畳む（issue を作って大元を閉じる）
//
// **再計測はこのループの必須の段である**。省略した時点でループは蓄積器へ退化し、効かなかった改善も環境に残り続ける。
//
// ここは記録を読み直さない。読むのは issue に書かれた観測だけである —— 記録は手元にしか無く、
// 週次が動く時点では別の機械かもしれない。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { errorMessage } from "../../lib/error-message.js";
import { issueRefs } from "../format.js";
import {
  ANSWER_SCHEMA,
  buildConcernPrompt,
  type Concern,
  foldedSources,
  holdsSecret,
  INTEGRATION_LABEL,
  parseConcerns,
  ROLLED_UP_REASON,
  type RollupSource,
  renderIntegrationBody,
  renderRollupComment,
  rollupDestinations,
  rollupTargets,
} from "../integration.js";
import { parseIssueSections } from "../issue.js";
import { readIssuePages } from "../issue-pages.js";
import { parseObservation } from "../observation.js";
import { resolvePeriod, toEpochSec, withinPeriod } from "../period.js";
import { eventPeriod } from "../period-event.js";
import {
  CHECKOUT_UNREADABLE,
  gitEnv,
  githubEnv,
  isCheckoutRoot,
  isIssueOf,
  issueNumberFrom,
  ORIGIN_RENAMED,
  ORIGIN_UNRESOLVED,
  originSlug,
} from "../remote.js";
import { clusterIssues, type FeedbackIssue, reevaluations, waitDominated } from "../score.js";
import { MODEL_ARGS } from "../summarize.js";
import { fetchWeeklyHistory } from "../weekly-history.js";
import { reportWeekly } from "../weekly-report.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

/** 関心への分解を求める Claude CLI の引数。 */
const CONCERN_ARGS: readonly string[] = [
  ...MODEL_ARGS,
  "--model",
  "sonnet",
  "--output-format",
  "json",
  "--json-schema",
  JSON.stringify(ANSWER_SCHEMA),
];

const CONSOLIDATE_TIMEOUT_MS = 180_000;

const GITHUB_TIMEOUT_MS = 15_000;

/**
 * コマンドラインの引数を読む。
 *
 * @returns 期間の両端と、関心へ畳むかどうか
 * @throws 知らない引数か、値の無い指定があるとき
 */
function readOptions() {
  try {
    return parseArgs({
      options: {
        from: { type: "string" },
        to: { type: "string" },
        event: { type: "boolean", default: false },
        consolidate: { type: "boolean", default: false },
      },
    }).values;
  } catch {
    throw new Error(
      "引数を読めません。使えるのは --from <日付> / --to <日付> / --event / --consolidate です",
    );
  }
}

/**
 * 実行のきっかけになった GitHub Actions のイベントを読む。
 *
 * @remarks
 * 手動実行の入力は、確かめた日付だけがログに出るよう、引数や環境変数では受け取りません。
 *
 * @returns イベントのファイルの中身
 * @throws イベントのファイルを読めないとき
 */
function readEvent(): string {
  try {
    return fs.readFileSync(process.env["GITHUB_EVENT_PATH"] ?? "", "utf8");
  } catch {
    throw new Error("--event は GitHub Actions の中だけで使えます");
  }
}

/**
 * リポジトリの根で gh を走らせる。
 *
 * @param args - gh に渡す引数
 * @returns 標準出力の前後の空白を除いたもの
 * @throws gh が失敗したとき
 */
function gh(args: readonly string[]): string {
  return execFileSync("gh", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: githubEnv(process.env),
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 16 * 1024 * 1024,
    timeout: GITHUB_TIMEOUT_MS,
    killSignal: "SIGKILL",
  }).trim();
}

/**
 * リポジトリの根で git を走らせる。
 *
 * @param args - git に渡す引数
 * @returns 標準出力の前後の空白を除いたもの
 * @throws git が失敗したとき
 */
function git(args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: gitEnv(process.env),
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/**
 * 送出先のリポジトリ。
 *
 * @remarks
 * 送出と同じ `origin` から導きます（{@link originSlug}）。**設定項目で宛先を持たない**のは、別の
 * 項目を置いた時点でリポジトリと無関係な先を読み書きできる形が生まれるためです。
 *
 * @returns `owner/repo`
 * @throws ここが作業ツリーの根でないか、GitHub のリポジトリを 1 つに決められないとき
 */
function repoSlug(): string {
  if (!isCheckoutRoot(git)) {
    throw new Error(CHECKOUT_UNREADABLE);
  }

  const slug = originSlug(git);

  if (slug === null) {
    throw new Error(ORIGIN_UNRESOLVED);
  }

  return slug;
}

/**
 * モデルへ関心の分解を求める。
 *
 * @param targets - 畳む対象の所見
 * @returns 分解された関心。モデルを動かせないか、答えが決めた形でなければ undefined
 */
function consolidate(targets: readonly RollupSource[]): readonly Concern[] | undefined {
  let output: string;

  try {
    output = execFileSync("claude", CONCERN_ARGS, {
      cwd: os.tmpdir(),
      encoding: "utf8",
      input: buildConcernPrompt(targets),
      stdio: ["pipe", "pipe", "ignore"],
      timeout: CONSOLIDATE_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });
  } catch {
    console.error(
      "モデルから答えを受け取れませんでした。claude が動くか、版が古くないかを確かめてください",
    );

    return undefined;
  }

  const concerns = parseConcerns(
    output,
    targets.map((target) => target.number),
  );

  if (concerns === undefined) {
    console.error("モデルの答えが決めた形ではありませんでした。もう一度実行してください");
  }

  return concerns;
}

/** 統合のラベルが付いた issue のうち、読む項目。 */
const INTEGRATION_ISSUE = z.object({ number: z.int().positive(), body: z.string() });

type IntegrationIssue = z.infer<typeof INTEGRATION_ISSUE>;

/** 作った統合 issue と、その根拠。 */
type Created = { readonly issue: number; readonly sources: readonly number[] };

/**
 * 関心 1 つを統合 issue にする。
 *
 * @param slug - 送出先の `owner/repo`
 * @param concern - 畳む関心
 * @returns gh が答えた issue の URL
 * @throws 作れないとき
 */
function createIntegration(slug: string, concern: Concern): string {
  return gh([
    "issue",
    "create",
    "-R",
    slug,
    "--title",
    concern.title,
    "--body",
    renderIntegrationBody(concern),
    "--label",
    INTEGRATION_LABEL,
  ]);
}

/**
 * 関心を順に統合 issue にする。
 *
 * @remarks
 * 1 つの関心で落ちても、ほかは作ります。全体を落とすと、作った先だけが残って大元が開いたままに
 * なります。
 *
 * @param slug - 送出先の `owner/repo`
 * @param concerns - 畳む関心
 * @param known - 作る前からある issue の番号
 * @returns 作った issue と、作れなかった関心の根拠。返事が食い違い、残りを止めたら undefined
 */
function createIntegrations(
  slug: string,
  concerns: readonly Concern[],
  known: readonly number[],
): { readonly created: readonly Created[]; readonly failed: readonly number[] } | undefined {
  const created: Created[] = [];
  const failed: number[] = [];

  for (const concern of concerns) {
    try {
      const url = createIntegration(slug, concern);
      const number = issueNumberFrom(url);
      const taken = known.includes(number) || created.some(({ issue }) => issue === number);

      if (taken || !isIssueOf(url, slug)) {
        const made = [...created.map(({ issue }) => issue), ...(taken ? [] : [number])];
        const reason = taken ? `起票の返事が、既にある #${number} を指しています` : ORIGIN_RENAMED;
        console.error(
          `${reason}。残りの起票を止め、大元は 1 つも閉じていません。作った issue: ${issueRefs(made) || "なし"}`,
        );

        return undefined;
      }

      console.log(`  #${number} ${concern.title}  ← ${issueRefs(concern.sources)}`);
      created.push({ issue: number, sources: concern.sources });
    } catch {
      failed.push(...concern.sources);
      console.error(
        `統合 issue を作れませんでした（この関心だけ飛ばす）: 根拠 ${issueRefs(concern.sources)}`,
      );
    }
  }

  return { created, failed };
}

/**
 * 畳んだ大元を閉じる。
 *
 * @param slug - 送出先の `owner/repo`
 * @param closable - 閉じてよい大元と、その畳み先
 * @returns すべて閉じられたら true
 */
function closeSources(slug: string, closable: ReadonlyMap<number, readonly number[]>): boolean {
  let closed = true;

  for (const [source, destinations] of closable) {
    try {
      gh([
        "issue",
        "close",
        String(source),
        "-R",
        slug,
        "--reason",
        ROLLED_UP_REASON,
        "--comment",
        renderRollupComment(destinations),
      ]);
    } catch {
      closed = false;
      console.error(`#${source} を閉じられませんでした（畳み先 ${issueRefs(destinations)}）`);
    }
  }

  return closed;
}

/**
 * 畳んだ先の issue を作り、大元を閉じる。
 *
 * @remarks
 * issue にならなかった関心の大元は、別の関心へ畳まれていても閉じません。閉じると、その関心の
 * 根拠を辿れなくなります。
 *
 * GitHub の返事が送出先と食い違うか、既にある番号を指していたら、残りの起票と、大元を閉じることを
 * 止めます。
 *
 * @param slug - 送出先の `owner/repo`
 * @param concerns - 畳む関心
 * @param known - 作る前からある issue の番号
 * @returns 起票と終了のすべてが済んだら true
 */
function applyRollup(
  slug: string,
  concerns: readonly Concern[],
  known: readonly number[],
): boolean {
  const withheld = concerns.filter(holdsSecret);
  const held = withheld.flatMap((concern) => concern.sources);

  if (withheld.length > 0) {
    console.log(
      `  秘密らしい形を含む ${withheld.length} の関心は投稿せず、その大元も閉じません: 根拠 ${issueRefs(held)}`,
    );
  }

  const result = createIntegrations(
    slug,
    concerns.filter((item) => !withheld.includes(item)),
    known,
  );
  if (result === undefined) return false;

  const { created, failed } = result;
  const { closable, kept } = rollupDestinations(created, [...held, ...failed]);
  const closed = closeSources(slug, closable);

  reportFolded(kept);

  return closed && failed.length === 0;
}

/**
 * 畳み先があるのに開いている大元を、人に渡す。
 *
 * @param folded - 大元と、その畳み先
 */
function reportFolded(folded: ReadonlyMap<number, readonly number[]>): void {
  for (const [source, destinations] of folded) {
    console.log(`  #${source} は開いたままです（畳み先 ${issueRefs(destinations)}）`);
  }

  if (folded.size > 0) {
    console.log(
      "  畳み先のある所見は、もう一度は畳みません。残りが無いことを確かめて閉じてください",
    );
  }
}

/**
 * 統合のラベルが付いた issue を、閉じたものも含めて読む。
 *
 * @param slug - 読む `owner/repo`
 * @returns 番号と本文。最後まで読めなければ undefined
 */
function readIntegrations(slug: string): readonly IntegrationIssue[] | undefined {
  try {
    const pages = readIssuePages(
      {
        slug,
        size: 100,
        args: `filterBy: { labels: ["${INTEGRATION_LABEL}"], states: [OPEN, CLOSED] }, orderBy: { field: CREATED_AT, direction: ASC }`,
        fields: "number body",
        issue: INTEGRATION_ISSUE,
      },
      gh,
    );

    return [...pages].flat();
  } catch {
    return undefined;
  }
}

/**
 * 指定された期間を読む。
 *
 * @param options - コマンドラインの引数
 * @returns 期間の両端。指定が無い側は undefined
 * @throws 期間を 2 通りで指定したか、イベントを読めないとき
 */
function askedPeriod({ from, to, event }: ReturnType<typeof readOptions>) {
  if (!event) {
    return { from, to };
  }

  if (from !== undefined || to !== undefined) {
    throw new Error("--event は --from / --to と一緒に使えません");
  }

  return eventPeriod(readEvent());
}

/**
 * 閉じていない所見を、関心へ畳む。
 *
 * @param slug - 読み書きする `owner/repo`
 * @param open - 閉じていない所見
 * @returns 畳む対象が無いか、すべて畳めたら true
 */
function consolidateOpen(slug: string, open: readonly FeedbackIssue[]): boolean {
  const candidates = rollupTargets(
    open.map(({ number, observation, sections }) => ({ number, observation, sections })),
  );

  if (candidates.length === 0) {
    console.log("\n統合: 畳む対象がありません（改善案を持つ未クローズの所見が無い）");

    return true;
  }

  const integrations = readIntegrations(slug);

  if (integrations === undefined) {
    console.log("\n統合: 前の統合を読めませんでした（何も作らず、何も閉じていません）");

    return false;
  }

  const folded = foldedSources(integrations);
  const targets = candidates.filter(({ number }) => !folded.has(number));
  const remaining = new Map(
    [...folded].filter(([source]) => candidates.some(({ number }) => number === source)),
  );

  if (targets.length === 0) {
    console.log("\n統合: 新しく畳む対象がありません");
    reportFolded(remaining);

    return true;
  }

  const concerns = consolidate(targets);

  if (concerns === undefined) {
    console.log("\n統合: 関心へ分解できませんでした（何も作らず、何も閉じていません）");

    return false;
  }

  console.log(`\n統合: ${targets.length} 件を ${concerns.length} の関心へ畳みます`);
  reportFolded(remaining);

  return applyRollup(slug, concerns, [
    ...open.map(({ number }) => number),
    ...integrations.map(({ number }) => number),
  ]);
}

/**
 * 期間内の所見を集計して報告し、指定があれば関心へ畳む。
 *
 * @throws 送出先を導けないとき、期間の指定が読めないとき
 */
function main(): void {
  const options = readOptions();
  const asked = askedPeriod(options);
  const period = resolvePeriod(asked.from, asked.to, Math.floor(Date.now() / 1000));
  const slug = repoSlug();
  const history = fetchWeeklyHistory(slug, gh);
  if (!history.complete) {
    console.log(history.diagnostic);
    process.exitCode = 1;
    return;
  }
  const raw = history.issues;

  // 検討課題は期間内に投稿された所見を使う。測り直しには週初より前の着地や再発、
  // 期間末までに閉じて後日届いた窓も要るため、取得した全件を渡す。
  const all: FeedbackIssue[] = [];
  const inPeriod: FeedbackIssue[] = [];
  let unparsed = 0;

  for (const item of raw) {
    const observation = parseObservation(item.body);

    if (observation === undefined) {
      // 人が手で書き換えた 1 件で週次全体を落とさない。数だけ報告する。
      unparsed += 1;

      continue;
    }

    const createdAt = toEpochSec(item.createdAt);
    const issue: FeedbackIssue = {
      number: item.number,
      labels: item.labels.nodes.map((label) => label.name),
      observation,
      sections: parseIssueSections(item.body),
      ...(createdAt === undefined ? {} : { createdAt }),
      ...(toEpochSec(item.closedAt) === undefined ? {} : { resolvedAt: toEpochSec(item.closedAt) }),
      completed: item.stateReason === "COMPLETED",
    };

    all.push(issue);

    if (createdAt !== undefined && withinPeriod(createdAt, period)) {
      inPeriod.push(issue);
    }
  }

  for (const line of reportWeekly({
    period,
    issues: inPeriod,
    clusters: clusterIssues(inPeriod),
    ...reevaluations(all, period.to),
    waiting: waitDominated(inPeriod),
    unparsed,
  })) {
    console.log(line);
  }

  // 畳み込みは明示したときだけ走らせる。既定を読むだけに保つのは、issue を作って閉じる副作用が
  // 既定に入ると、意図しない畳み込みが起きたときに気づく人がいないため。
  if (!options.consolidate) {
    return;
  }

  const open = new Set(raw.filter((item) => item.closedAt === null).map((item) => item.number));
  const done = consolidateOpen(
    slug,
    all.filter((issue) => open.has(issue.number)),
  );

  if (!done) process.exitCode = 1;
}

/* istanbul ignore next -- CLI entry。起動経路は make closed-loop-weekly が実地で通す。 */
try {
  main();
} catch (error) {
  console.error(`❌ ${errorMessage(error)}`);
  process.exit(1);
}
