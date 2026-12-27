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

import { errorMessage } from "../../lib/error-message.js";
import { issueRefs } from "../format.js";
import {
  buildConcernPrompt,
  type Concern,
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
    output = execFileSync("claude", [...MODEL_ARGS, "--model", "sonnet"], {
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

/**
 * 畳んだ先の issue を作り、大元を閉じる。
 *
 * @remarks
 * issue にならなかった関心の大元は、別の関心へ畳まれていても閉じません。閉じると、その関心の
 * 根拠が次の週次で拾われなくなります。
 *
 * GitHub が別の名前のリポジトリに作ったと答えたら、残りの起票と、大元を閉じることを止めます。
 *
 * @param slug - 送出先の `owner/repo`
 * @param concerns - 畳む関心
 */
function applyRollup(slug: string, concerns: readonly Concern[]): void {
  const created: { issue: number; sources: readonly number[] }[] = [];
  const withheld = concerns.filter(holdsSecret);
  const held = withheld.flatMap((concern) => concern.sources);

  if (withheld.length > 0) {
    console.log(
      `  秘密らしい形を含む ${withheld.length} の関心は投稿せず、その大元も閉じません: 根拠 ${issueRefs(withheld.flatMap((concern) => concern.sources))}`,
    );
  }

  // 1 つの関心で落ちても他は畳む。全体を落とすと、既に作った先だけが残って大元が開いたまま
  // になり、次回また同じ関心が作られる。
  for (const concern of concerns.filter((item) => !withheld.includes(item))) {
    try {
      const url = gh([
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
      const number = issueNumberFrom(url);

      if (!isIssueOf(url, slug)) {
        const made = issueRefs([...created.map(({ issue }) => issue), number]);
        console.error(
          `${ORIGIN_RENAMED}。残りの起票を止め、大元は 1 つも閉じていません。作った issue: ${made}`,
        );
        process.exitCode = 1;

        return;
      }

      console.log(`  #${number} ${concern.title}  ← ${issueRefs(concern.sources)}`);
      created.push({ issue: number, sources: concern.sources });
    } catch {
      held.push(...concern.sources);
      console.error(
        `統合 issue を作れませんでした（この関心だけ飛ばす）: 根拠 ${issueRefs(concern.sources)}`,
      );
    }
  }

  const { closable, kept } = rollupDestinations(created, held);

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
      console.error(`#${source} を閉じられませんでした（畳み先 ${issueRefs(destinations)}）`);
    }
  }

  for (const [source, destinations] of kept) {
    console.log(`  #${source} は開いたままです（畳み先 ${issueRefs(destinations)}）`);
  }

  if (kept.size > 0) {
    console.log(
      "  開いたままの所見は、次の統合で同じ関心がもう一度作られることがあります。残りを確かめたら閉じてください",
    );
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
 */
function consolidateOpen(slug: string, open: readonly FeedbackIssue[]): void {
  const targets = rollupTargets(
    open.map(({ number, observation, sections }) => ({ number, observation, sections })),
  );

  if (targets.length === 0) {
    console.log("\n統合: 畳む対象がありません（改善案を持つ未クローズの所見が無い）");

    return;
  }

  const concerns = consolidate(targets);

  if (concerns === undefined) {
    console.log("\n統合: 関心へ分解できませんでした（何も作らず、何も閉じていません）");
    process.exitCode = 1;

    return;
  }

  console.log(`\n統合: ${targets.length} 件を ${concerns.length} の関心へ畳みます`);
  applyRollup(slug, concerns);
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
  consolidateOpen(
    slug,
    all.filter((issue) => open.has(issue.number)),
  );
}

/* istanbul ignore next -- CLI entry。起動経路は make closed-loop-weekly が実地で通す。 */
try {
  main();
} catch (error) {
  console.error(`❌ ${errorMessage(error)}`);
  process.exit(1);
}
