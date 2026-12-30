// 分割した 1 台が、テスト結果の外で落ちたことを報告へ載せる。
//
// 合流側が読むのは実行系の JSON レポートだけで、そこに現れるのは**ケースの成否とカバレッジ**である。
// 台の vitest が失敗を 1 件も記録せずに非ゼロで終わったとき（実行系そのものの異常、後始末で投げた
// 例外、機械の停止）、その事実はどの台のどのファイルにも残らない。合流は成立し、本文は「全件通りました」
// と述べる —— 検査は赤いのに、本文だけが緑を主張する状態になる（[README](../README.md)）。
//
// 各台は自分の終了コードを書き出し、合流側がそれを読む。**判定は台が持ち、ここは運ぶだけ**である。

import { tailBlock } from "./format";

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

/** 台の節を足した後の全体の上限。PR コメントが 45,000 字で切られるので、その内側に置く。 */
const WHOLE_BUDGET = 44_000;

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
 * 落ちた台の節を組む。
 *
 * @remarks
 * 記録は台ごとに同じ長さまで載せ、長ければ終わりの側を残す。枠が足りなくても、名乗りと終了コードは残す。
 *
 * @param outcomes - 全台の結果
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @param room - この節に使える文字数
 * @returns 報告の本文の一節。落ちた台が無ければ空文字
 */
export function formatShardOutcomes(
  outcomes: readonly ShardOutcome[],
  hasTestFailure: boolean,
  room: number,
): string {
  const failed = failedShards(outcomes);
  if (failed.length === 0) return "";

  const lead = leadOf(failed.length, hasTestFailure);
  const fixed = failed.reduce(
    (sum, outcome) => sum + headingOf(outcome).length + GAP.length * 2,
    lead.length,
  );
  const share = Math.floor((room - fixed) / failed.length);

  return [
    lead,
    ...failed.flatMap((outcome) => [
      headingOf(outcome),
      tailBlock(outcome.tail || EMPTY_TAIL, share).join("\n"),
    ]),
  ].join(GAP);
}

/**
 * テストの集計と、落ちた台の節を、上限の中で 1 つの本文にする。
 *
 * @remarks
 * 落ちたテストが在れば、集計を先に置き、場所も先に渡す。コメントは後ろから切られるので、落ちたテストの
 * 名前を残すため。
 *
 * 無ければ、台の節を先に置く。集計は「通った」としか言えないので、先に置くと、読み手は赤の理由に
 * 辿り着く前に納得してしまう。集計が長いときは、場所を半分ずつにする。
 *
 * @param write - 使える文字数を受け取って、テストの集計を書く関数
 * @param outcomes - 全台の結果
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @param budget - 全体の上限
 * @returns 報告の本文
 */
export function withShardOutcomes(
  write: (room: number) => string,
  outcomes: readonly ShardOutcome[],
  hasTestFailure: boolean,
  budget = WHOLE_BUDGET,
): string {
  const sectionOf = (room: number) => formatShardOutcomes(outcomes, hasTestFailure, room);
  const smallest = sectionOf(0);
  if (smallest === "") return write(budget);

  const both = budget - DIVIDER.length;

  if (hasTestFailure) {
    const body = write(both - smallest.length);

    return [body, sectionOf(both - body.length)].join(DIVIDER);
  }

  const section = sectionOf(both - write(Math.floor(both / 2)).length);

  return [section, write(both - section.length)].join(DIVIDER);
}
