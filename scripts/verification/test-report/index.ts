// テスト実行系の JSON レポート（Vitest / Playwright）から、失敗だけの報告本文を書き出す入口。
//
// 組み立ては [format.ts](format.ts) が持つ。ここが担うのは読み書きと終了コードだけである。
//
//   pnpm exec tsx scripts/verification/test-report <report.json> <tail.log> <出力先> [台の結果の置き場] [終了コード] [lcov.info] [--budget=<文字数>]
//
// **台の結果の置き場**は分割実行のときだけ渡す。合流した JSON はケースの成否とカバレッジしか持たず、
// 台がテスト結果の外で落ちたことは現れない（[shard-outcome.ts](shard-outcome.ts)）。
//
// **終了コードと lcov.info** は、カバレッジを測る実行のときだけ渡す。しきい値で落ちたことは JSON に現れない。
//
// **--budget** は、ほかの報告とつなげて 1 つのコメントにするときに渡す。無ければ、コメント 1 つ分の既定の上限を使う。
// 集計の 1 行と台の終了コードも収まらない上限は、使い方の誤りとして終了コード 2 で終わる。
//
// **読めなかったら黙って空にしない。** JSON が無い・壊れている・形が違うのは「失敗が無い」ではなく「何が起きたか
// 分からない」であり、そのまま緑の報告へ倒すと壊れた瞬間から永久に通る
// （[README](../../README.md)）。理由を本文に書いて、末尾のログを添える。
import fs from "node:fs";
import path from "node:path";

import { type CoverageShortfall, parseCoverageShortfalls } from "./coverage-shortfall";
import { type Draft, fitWithin } from "./fit-within";
import { describeReport, describeUndecided, type Summary, summarise } from "./format";
import { parseShardOutcome, type ShardOutcome, withShardOutcomes } from "./shard-outcome";

/** 触ってよい場所。作業ツリーと、実行系が中間物を置く場所に限る。 */
const ALLOWED_ROOTS: readonly string[] = [
  path.resolve(process.cwd()),
  path.resolve("/tmp"),
  path.resolve("/private/tmp"),
];

/** 書き出し先としてだけ許す、ファイルでない綴り。 */
const ALLOWED_SINKS: readonly string[] = ["/dev/stdout", "/dev/stderr", "/dev/null"];

/**
 * 引数で渡された道を、触ってよい場所の内側に限る。
 *
 * @remarks
 * ここは CI の recipe からも手元からも呼ばれる。引数をそのまま `fs` へ渡すと、呼ぶ側を
 * 間違えれば作業ツリーの外を読み書きできるので、入口で閉じる。区切りまで見るので、
 * `/tmp` の隣（`/tmpfoo`）は内側にならない。
 *
 * @param candidate - 引数で渡された道
 * @param sinks - ファイルでなくても許す書き出し先
 * @returns 解決した道
 * @throws 触ってよい場所の外を指すとき
 */
function resolveInside(candidate: string, sinks: readonly string[] = []): string {
  const resolved = path.resolve(candidate);

  for (const sink of sinks) {
    if (resolved === sink) return sink;
  }

  for (const root of ALLOWED_ROOTS) {
    if (resolved === root) return root;
    if (resolved.startsWith(`${root}${path.sep}`)) return resolved;
  }

  throw new Error(`触ってよい場所の外を指しています: ${candidate}`);
}

const BUDGET_FLAG = "--budget=";

const [reportArg, tailArg, outputArg, shardStatusArg, exitCodeArg, lcovArg] = process.argv
  .slice(2)
  .filter((arg) => !arg.startsWith(BUDGET_FLAG));

/** 上限の既定。PR コメントは 45,000 字で切られ、issue の本文は 65,536 字を超えると立たないので、その内側に置く。 */
const DEFAULT_BUDGET = 44_000;

const budgetArg =
  process.argv.find((arg) => arg.startsWith(BUDGET_FLAG))?.slice(BUDGET_FLAG.length) ??
  String(DEFAULT_BUDGET);

/** 書き出すファイルの文字数の上限。整数の表記でなければ NaN。 */
const budget = /^\d+$/.test(budgetArg) ? Number(budgetArg) : Number.NaN;

if (!reportArg || !tailArg || !outputArg || !Number.isSafeInteger(budget)) {
  process.stderr.write(
    "使い方: tsx scripts/verification/test-report <report.json> <tail.log> <出力先> [台の結果の置き場] [終了コード] [lcov.info] [--budget=<文字数>]\n",
  );
  process.exit(2);
}

const reportPath = resolveInside(reportArg);
const tailPath = resolveInside(tailArg);
const outputPath = resolveInside(outputArg, ALLOWED_SINKS);

const tailLog = ((): string => {
  try {
    return fs.readFileSync(tailPath, "utf8");
  } catch {
    return "(末尾のログを読めませんでした)";
  }
})();

/**
 * 台が書き出した結果を読む。
 *
 * @remarks
 * **置き場が無いことと、台が落ちなかったことは別である。** 前者は分割していない実行（手元の
 * `test-full`）で普通に起きるので空で返す。後者は各ファイルの終了コードが述べる。
 */
const shardOutcomes = ((): readonly ShardOutcome[] => {
  if (!shardStatusArg) return [];

  let entries: string[];
  try {
    entries = fs.readdirSync(resolveInside(shardStatusArg)).toSorted();
  } catch {
    return [];
  }

  return entries.flatMap((entry) => {
    try {
      return [
        parseShardOutcome(fs.readFileSync(path.join(resolveInside(shardStatusArg), entry), "utf8")),
      ];
    } catch {
      return [];
    }
  });
})();

/** 終了コードを渡さない呼び出しは、カバレッジを測っていない。記録が無いときは、不足を述べずに記録の末尾へ任せる。 */
const shortfalls = ((): readonly CoverageShortfall[] => {
  if (!lcovArg) return [];

  try {
    return parseCoverageShortfalls(fs.readFileSync(resolveInside(lcovArg), "utf8"));
  } catch {
    return [];
  }
})();

/** テストの集計。 */
type Tally = { readonly draft: Draft; readonly hasTestFailure: boolean };

/**
 * 何が起きたかを決められないときの結果を組む。
 *
 * @param reasons - 決められない理由の行
 * @returns 集計。落ちたテストは分からないので、無いものとして返す
 */
function undecided(...reasons: readonly string[]): Tally {
  return { draft: describeUndecided(reasons, tailLog), hasTestFailure: false };
}

const { draft, hasTestFailure } = ((): Tally => {
  let raw: string;
  try {
    raw = fs.readFileSync(reportPath, "utf8");
  } catch {
    return undecided(
      `**JSON レポート（\`${reportPath}\`）がありません。**`,
      "失敗が無かったのか、レポートを書く前に落ちたのかを、この報告からは決められません。",
    );
  }

  let summary: Summary | undefined;
  try {
    summary = summarise(raw);
  } catch {
    return undecided(
      "**JSON レポートを読めませんでした（形が期待と違います）。**",
      "失敗が無かったのか、レポートの形が変わったのかを、この報告からは決められません。",
    );
  }

  if (!summary) {
    return undecided(
      "**JSON レポートの形を見分けられませんでした**（Vitest でも Playwright でもない）。",
      "失敗が無かったのか、別の実行系が書いたのかを、この報告からは決められません。",
    );
  }

  return {
    draft: describeReport(summary, tailLog, { exitCode: Number(exitCodeArg ?? 0), shortfalls }),
    hasTestFailure: summary.failures.length > 0,
  };
})();

const text = fitWithin(withShardOutcomes(draft, shardOutcomes, hasTestFailure), budget);

if (text === undefined) {
  process.stderr.write(`上限の ${budget} 字には、集計と台の終了コードが収まりません。\n`);
  process.exit(2);
}

fs.writeFileSync(outputPath, text);
