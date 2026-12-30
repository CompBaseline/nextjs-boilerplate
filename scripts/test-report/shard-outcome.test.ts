import { describe, expect, it } from "vitest";

import { type Draft, fitWithin } from "./fit-within";
import { describeReport } from "./format";
import {
  failedShards,
  formatShardOutcomes,
  parseShardOutcome,
  withShardOutcomes,
} from "./shard-outcome";

/** 節に十分な枠。 */
const ROOM = 4_000;

/** 台が書き出す綴りを組む。本番と同じ形で読ませるため、テスト側で手書きしない。 */
function statusFile(shard: string, exit: string, tail = "ログ"): string {
  return `shard=${shard}\nexit=${exit}\n--- tail ---\n${tail}\n`;
}

describe("parseShardOutcome", () => {
  // ----- 正常系 -----
  it("名乗り・終了コード・ログの末尾を読み分ける", () => {
    expect(parseShardOutcome(statusFile("3/4", "1", "落ちた理由"))).toEqual({
      shard: "3/4",
      exitCode: 1,
      tail: "落ちた理由",
    });
  });

  it("ログの末尾が複数行でも、区切りから後ろを丸ごと持つ", () => {
    expect(parseShardOutcome(statusFile("1/4", "0", "一行目\n二行目")).tail).toBe("一行目\n二行目");
  });

  // ----- 異常系 -----
  it("終了コードが数でなければ不明として残す（異常なしへ倒さない）", () => {
    expect(parseShardOutcome(statusFile("2/4", "")).exitCode).toBeNaN();
  });

  it("形が変わって名乗りが無くても、台が在ったことは残す", () => {
    const outcome = parseShardOutcome("まったく違う中身");

    expect(outcome.shard).toBe("(不明な台)");
    expect(outcome.exitCode).toBeNaN();
  });
});

describe("failedShards", () => {
  // ----- 正常系 -----
  it("終了コード 0 の台を落とし、名乗りの順に並べる", () => {
    const outcomes = ["3/4", "1/4", "2/4"].map((shard, index) =>
      parseShardOutcome(statusFile(shard, index === 1 ? "0" : "1")),
    );

    expect(failedShards(outcomes).map((outcome) => outcome.shard)).toEqual(["2/4", "3/4"]);
  });

  it("終了コードが不明な台は落ちた側に数える", () => {
    expect(failedShards([parseShardOutcome(statusFile("1/4", "x"))])).toHaveLength(1);
  });
});

describe("formatShardOutcomes", () => {
  // ----- 正常系 -----
  it("全台が 0 なら何も述べない", () => {
    const outcomes = ["1/4", "2/4"].map((shard) => parseShardOutcome(statusFile(shard, "0")));

    expect(formatShardOutcomes(outcomes, false, ROOM)).toBe("");
  });

  it("落ちた台の名乗りと終了コードを、集計より先に述べる", () => {
    const body = formatShardOutcomes(
      [parseShardOutcome(statusFile("3/4", "1", "何も出なかった"))],
      false,
      ROOM,
    );

    expect(body).toContain("**1 台が、テスト結果の外で落ちています**。");
    expect(body).toContain("### 台 3/4 —— 終了コード 1");
    expect(body).toContain("何も出なかった");
  });

  it("終了コードが不明でも台を伏せない", () => {
    const body = formatShardOutcomes([parseShardOutcome(statusFile("2/4", "x"))], false, ROOM);

    expect(body).toContain("### 台 2/4 —— 終了コード 不明");
  });

  // ----- 異常系 -----
  it("その台のログが空でも、落ちた事実を述べる", () => {
    const body = formatShardOutcomes([parseShardOutcome(statusFile("1/4", "2", ""))], false, ROOM);

    expect(body).toContain("### 台 1/4 —— 終了コード 2");
    expect(body).toContain("(その台のログが空でした)");
  });
});

describe("withShardOutcomes", () => {
  const ended = (tail: string, shard = "3/4", exit = "1") =>
    parseShardOutcome(statusFile(shard, exit, tail));
  const SHARDS = ["1/4", "2/4", "3/4", "4/4"];
  const TALLY: Draft = { count: 0, hasNames: false, write: () => "集計" };
  const bodyOf = (outcomes: readonly ReturnType<typeof ended>[], hasTestFailure: boolean) =>
    withShardOutcomes(TALLY, outcomes, hasTestFailure).write({ details: 0, names: 0, log: 9_000 });

  // ----- 正常系 -----
  it("落ちた台が無ければ、集計をそのまま返す", () => {
    expect(withShardOutcomes(TALLY, [ended("ログ", "1/4", "0")], true)).toBe(TALLY);
  });

  it("落ちたテストが在れば、集計を先に置き、台の終了コードだけを述べる", () => {
    expect(bodyOf([ended("落ちた理由")], true)).toBe(
      [
        "集計",
        "---",
        "**1 台が、0 でない終了コードで終わりました**。テストが落ちた台も、ここに入ります。",
        "### 台 3/4 —— 終了コード 1",
        "```text\n落ちた理由\n```",
      ].join("\n\n"),
    );
  });

  it("落ちたテストが無ければ、テスト結果の外で落ちた台を先に述べる", () => {
    const body = bodyOf([ended("落ちた理由")], false);

    expect(body.startsWith("**1 台が、テスト結果の外で落ちています**。")).toBe(true);
    expect(body.endsWith("\n\n---\n\n集計")).toBe(true);
  });

  // ----- 境界値 -----
  it.each([
    ["落ちたテストが在れば", true],
    ["落ちたテストが無ければ", false],
  ])("%s、台の長い記録を同じ長さずつ、終わりの側だけ載せる", (_name, hasTestFailure) => {
    const outcomes = SHARDS.map((shard) => ended(`はじめ${"x".repeat(20_000)}おわり`, shard));
    const text = fitWithin(withShardOutcomes(TALLY, outcomes, hasTestFailure), 44_000) ?? "";
    const kept = [...text.matchAll(/末尾の (\d+) 文字だけ/g)].map(([, count]) => Number(count));

    expect(new Set(kept).size).toBe(1);
    expect(kept).toHaveLength(SHARDS.length);
    expect(text.match(/おわり\n```$/gm)).toHaveLength(SHARDS.length);
    expect(text).not.toContain("はじめ");
    expect(text.length).toBeLessThanOrEqual(44_000);
    expect(text.length).toBeGreaterThan(43_990);
  });

  it("失敗の詳細は、台の記録より先に場所を取る", () => {
    const failures = Array.from({ length: 5 }, (_, index) => ({
      file: "a.test.ts",
      name: `ケース ${index}`,
      message: "z".repeat(300),
    }));
    const summary = { total: 5, failures, failedWithoutTestFailure: false };
    const draft = withShardOutcomes(describeReport(summary, ""), [ended("x".repeat(9_000))], true);
    const text = fitWithin(draft, 3_000) ?? "";

    expect(text.match(/^### `ケース/gm)).toHaveLength(5);
    expect(text).toContain("### 台 3/4 —— 終了コード 1");
    expect(text).toContain("記録は 9000 文字あり");
  });

  // ----- 異常系 -----
  it("終了コードが不明な台と、記録が空の台も述べる", () => {
    const body = bodyOf([ended("", "2/4", "x")], true);

    expect(body).toContain("### 台 2/4 —— 終了コード 不明");
    expect(body).toContain("(その台のログが空でした)");
  });
});
