// 分割した 1 台が、テスト結果の外で落ちたことを報告へ載せる。
//
// 合流側が読むのは実行系の JSON レポートだけで、そこに現れるのは**ケースの成否とカバレッジ**である。
// 台の vitest が失敗を 1 件も記録せずに非ゼロで終わったとき（実行系そのものの異常、後始末で投げた
// 例外、機械の停止）、その事実はどの台のどのファイルにも残らない。合流は成立し、本文は「全件通りました」
// と述べる —— 検査は赤いのに、本文だけが緑を主張する状態になる（[README](../../README.md)）。
//
// 各台は自分の終了コードを書き出し、合流側がそれを読む。**判定は台が持ち、ここは運ぶだけ**である。

import type { Draft } from "./fit-within";
import { tailWriter } from "./format";

/** 分割の 1 台が、何を返して終わったか。 */
export type ShardOutcome = {
  /** 台の名乗り（`3/4` の形）。 */
  readonly shard: string;
  readonly exitCode: number;
  /** その台自身のログの末尾。合流側の機械には無いので、台が書いたものを運ぶ。 */
  readonly tail: string;
};

const TAIL_MARKER = "--- tail ---";

/** 台の節の、書き出しと見出しと記録の間。 */
const GAP = "\n\n";

const EMPTY_TAIL = "(その台のログが空でした)";

/** 本文と台の節の境目。 */
const DIVIDER = "\n\n---\n\n";

/**
 * 台が書き出した 1 件を読む。
 *
 * @remarks
 * 読めない綴りは**捨てずに終了コード不明として残す**。台が書いたファイルが在る以上その台は走って
 * おり、形が変わったことを「異常なし」へ倒すと、変わった瞬間から永久に通る。
 *
 * @param content - 台が書き出したファイルの中身
 * @returns 台の名乗り・終了コード（読めなければ NaN）・末尾のログ
 */
export function parseShardOutcome(content: string): ShardOutcome {
  const separator = `${TAIL_MARKER}\n`;
  const separatorAt = content.indexOf(separator);
  const hasTail = separatorAt !== -1;
  const head = hasTail ? content.slice(0, separatorAt) : content;
  const tail = hasTail ? content.slice(separatorAt + separator.length) : "";
  const fields = new Map(
    head
      .split("\n")
      .map((line) => line.split("=", 2))
      .filter((pair): pair is [string, string] => pair.length === 2)
      .map(([key, value]) => [key.trim(), value.trim()]),
  );

  const rawExit = fields.get("exit") ?? "";
  const exitCode = /^-?\d+$/.test(rawExit) ? Number(rawExit) : Number.NaN;

  return { shard: fields.get("shard") || "(不明な台)", exitCode, tail: tail.trimEnd() };
}

/**
 * 落ちた台だけを、名乗りの順で返す。
 *
 * @param outcomes - 全台の結果
 * @returns 終了コードが 0 でない台
 */
export function failedShards(outcomes: readonly ShardOutcome[]): readonly ShardOutcome[] {
  return outcomes
    .filter((outcome) => outcome.exitCode !== 0)
    .toSorted((a, b) => a.shard.localeCompare(b.shard, "en"));
}

/**
 * 台の見出しを組む。
 *
 * @param outcome - 台の結果
 * @returns 名乗りと終了コードの見出し
 */
function headingOf(outcome: ShardOutcome): string {
  const code = Number.isNaN(outcome.exitCode) ? "不明" : String(outcome.exitCode);

  return `### 台 ${outcome.shard} —— 終了コード ${code}`;
}

/**
 * 台の節の書き出し。
 *
 * @remarks
 * テストが落ちた台も 0 以外で終わるので、落ちたテストが在れば、テスト結果の外で落ちたとは言えない。
 *
 * @param count - 落ちた台の数
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @returns 書き出しの文
 */
function leadOf(count: number, hasTestFailure: boolean): string {
  return hasTestFailure
    ? `**${count} 台が、0 でない終了コードで終わりました**。テストが落ちた台も、ここに入ります。`
    : `**${count} 台が、テスト結果の外で落ちています**。` +
        "合流した結果には失敗が現れないため、下のテストの集計だけでは緑に見えます。";
}

/**
 * 落ちた台の節を書く関数を作る。
 *
 * @param outcomes - 全台の結果
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @returns 台ごとに載せる記録の文字数の上限を受け取り、報告の本文の一節を返す関数。落ちた台が無ければ undefined
 */
export function shardSectionWriter(
  outcomes: readonly ShardOutcome[],
  hasTestFailure: boolean,
): ((kept: number) => string) | undefined {
  const failed = failedShards(outcomes).map((outcome) => ({
    heading: headingOf(outcome),
    tail: tailWriter(outcome.tail || EMPTY_TAIL),
  }));
  if (failed.length === 0) return undefined;

  const lead = leadOf(failed.length, hasTestFailure);

  return (kept) =>
    [lead, ...failed.flatMap(({ heading, tail }) => [heading, tail(kept).join("\n")])].join(GAP);
}

/**
 * テストの集計へ、落ちた台の節を足す。
 *
 * @remarks
 * 落ちたテストが在れば、集計を先に置く。コメントは後ろから切られるので、落ちたテストの名前を残すため。
 *
 * 無ければ、台の節を先に置く。集計は「通った」としか言えないので、先に置くと、読み手は赤の理由に
 * 辿り着く前に納得してしまう。
 *
 * @param draft - テストの集計
 * @param outcomes - 全台の結果
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @returns 台の節を足した報告
 */
export function withShardOutcomes(
  draft: Draft,
  outcomes: readonly ShardOutcome[],
  hasTestFailure: boolean,
): Draft {
  const sectionOf = shardSectionWriter(outcomes, hasTestFailure);
  if (sectionOf === undefined) return draft;

  return {
    ...draft,
    write: (shape) => {
      const body = draft.write(shape);
      const section = sectionOf(shape.log);

      return (hasTestFailure ? [body, section] : [section, body]).join(DIVIDER);
    },
  };
}
