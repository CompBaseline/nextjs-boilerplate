// 分割した 1 台が、テスト結果の外で落ちたことを報告へ載せる。
//
// 合流側が読むのは実行系の JSON レポートだけで、そこに現れるのは**ケースの成否とカバレッジ**である。
// 台の vitest が失敗を 1 件も記録せずに非ゼロで終わったとき（実行系そのものの異常、後始末で投げた
// 例外、機械の停止）、その事実はどの台のどのファイルにも残らない。合流は成立し、本文は「全件通りました」
// と述べる —— 検査は赤いのに、本文だけが緑を主張する状態になる（[README](../README.md)）。
//
// 各台は自分の終了コードを書き出し、合流側がそれを読む。**判定は台が持ち、ここは運ぶだけ**である。

import { codeBlock, tailBlock } from "./format";

/** 分割の 1 台が、何を返して終わったか。 */
export type ShardOutcome = {
  /** 台の名乗り（`3/4` の形）。 */
  readonly shard: string;
  readonly exitCode: number;
  /** その台自身のログの末尾。合流側の機械には無いので、台が書いたものを運ぶ。 */
  readonly tail: string;
};

const TAIL_MARKER = "--- tail ---";

/** 台の節を足した後の全体の上限。PR コメントが 45,000 字で切られるので、その内側に置く。 */
const WHOLE_BUDGET = 44_000;

/** 記録が 1 文字増えたときに、囲みまで含めて増えうる文字数。囲みの記号が続くと、開きと閉じも伸びる。 */
const GROWTH = 3;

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
 * 記録の終わりの側を、囲みと注記を含めて決まった長さに収める。
 *
 * @param tail - 台の記録
 * @param room - 囲みと注記を含めて使える文字数
 * @returns 塊の行
 */
function tailWithin(tail: string, room: number): readonly string[] {
  let limit = Math.max(1, Math.min(room, tail.length));
  let block = tailBlock(tail, limit);

  while (limit > 1 && block.join("\n").length > room) {
    const over = block.join("\n").length - room;
    limit = Math.max(1, limit - Math.ceil(over / GROWTH));
    block = tailBlock(tail, limit);
  }

  return block;
}

/**
 * 落ちたテストが在るときに、0 以外で終わった台を述べる。
 *
 * @remarks
 * テストが落ちた台も 0 以外で終わるので、テスト結果の外で落ちたとは言えない。
 *
 * @param failed - 0 以外で終わった台
 * @param room - この節に使える文字数
 * @returns 節の本文
 */
function describeEndedShards(failed: readonly ShardOutcome[], room: number): string {
  const lead =
    `**${failed.length} 台が、0 でない終了コードで終わりました**。` +
    "テストが落ちた台も、ここに入ります。";
  const fixed = [lead, ...failed.map(headingOf)].reduce((sum, text) => sum + text.length + 4, 0);
  const share = Math.floor((room - fixed) / failed.length);

  return [
    lead,
    ...failed.map((outcome) =>
      [headingOf(outcome), "", ...tailWithin(outcome.tail || EMPTY_TAIL, share)].join("\n"),
    ),
  ].join("\n\n");
}

/**
 * 落ちた台を報告の本文へ組む。落ちた台が無ければ空文字を返す。
 *
 * @remarks
 * **テストの集計より前に置く。** 集計は「通った」としか言えないので、後ろに置くと読み手は先に
 * 緑を読み、赤の理由に辿り着く前に納得してしまう。
 *
 * @param outcomes - 全台の結果
 * @param fence - 末尾のログを記法として読まれない塊にする関数
 * @returns 報告の本文の一節。落ちた台が無ければ空文字
 */
export function formatShardOutcomes(
  outcomes: readonly ShardOutcome[],
  fence: (text: string) => readonly string[],
): string {
  const failed = failedShards(outcomes);
  if (failed.length === 0) return "";

  const lines: string[] = [
    `**${failed.length} 台が、テスト結果の外で落ちています**。` +
      "合流した結果には失敗が現れないため、下のテストの集計だけでは緑に見えます。",
    "",
  ];

  for (const outcome of failed) {
    lines.push(headingOf(outcome), "", ...fence(outcome.tail || EMPTY_TAIL), "");
  }

  return lines.join("\n").trimEnd();
}

/**
 * テストの集計へ、落ちた台の節を足す。
 *
 * @remarks
 * 落ちたテストが在れば、集計を先に置く。コメントは後ろから切られるので、落ちたテストの名前を残すため。
 *
 * @param body - テストの集計
 * @param outcomes - 全台の結果
 * @param hasTestFailure - 集計に、落ちたテストが在るか
 * @returns 報告の本文
 */
export function withShardOutcomes(
  body: string,
  outcomes: readonly ShardOutcome[],
  hasTestFailure: boolean,
): string {
  const failed = failedShards(outcomes);
  if (failed.length === 0) return body;

  return hasTestFailure
    ? [body, describeEndedShards(failed, WHOLE_BUDGET - body.length - DIVIDER.length)].join(DIVIDER)
    : [formatShardOutcomes(outcomes, codeBlock), body].join(DIVIDER);
}
