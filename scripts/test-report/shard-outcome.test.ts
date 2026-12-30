import { describe, expect, it } from "vitest";

import { formatReport } from "./format";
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

  // ----- 正常系 -----
  it("落ちた台が無ければ、集計をそのまま返す", () => {
    expect(withShardOutcomes(() => "集計", [ended("ログ", "1/4", "0")], true)).toBe("集計");
  });

  it("落ちたテストが在れば、集計を先に置き、台の終了コードだけを述べる", () => {
    const body = withShardOutcomes(() => "集計", [ended("落ちた理由")], true);

    expect(body).toBe(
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
    const body = withShardOutcomes(() => "集計", [ended("落ちた理由")], false);

    expect(body.startsWith("**1 台が、テスト結果の外で落ちています**。")).toBe(true);
    expect(body.endsWith("\n\n---\n\n集計")).toBe(true);
  });

  // ----- 境界値 -----
  it.each([
    ["長い記録", "x".repeat(20_000)],
    ["囲みの記号が続く記録", "`".repeat(20_000)],
  ])("%sが 4 台分在っても、集計を残し、全体をコメントの上限に収める", (_name, tail) => {
    const summary = "s".repeat(40_000);
    const body = withShardOutcomes(
      () => summary,
      SHARDS.map((shard) => ended(`${tail}おわり`, shard)),
      true,
    );

    expect(body.startsWith(summary)).toBe(true);
    expect(body.length).toBeLessThanOrEqual(44_000);
    for (const shard of SHARDS) expect(body).toContain(`### 台 ${shard} —— 終了コード 1`);
    expect(body.match(/おわり\n`{3,}$/gm)).toHaveLength(SHARDS.length);
    expect(body.length).toBeGreaterThan(43_900);
  });

  it("枠に余裕が在れば、長い記録も全部載せる", () => {
    const tail = `はじめ${"x".repeat(9_000)}おわり`;

    expect(withShardOutcomes(() => "集計", [ended(tail)], true)).toContain(`\n${tail}\n`);
  });

  it("記録を切るときは、終わりの側を残す", () => {
    const body = withShardOutcomes(
      () => "s".repeat(43_000),
      [ended(`${"x".repeat(5_000)}おわり`)],
      true,
    );

    expect(body).toContain("記録は 5003 文字あり、末尾の");
    expect(body).toContain("xおわり\n```");
  });

  it.each([
    ["落ちたテストが在る", true],
    ["落ちたテストが無い", false],
  ])("%sとき、集計がどれだけ長くても、台の節と合わせて上限に収める", (_name, hasTestFailure) => {
    for (const budget of [700, 2_000, 44_000]) {
      const body = withShardOutcomes(
        (room) => "s".repeat(room),
        SHARDS.map((shard) => ended("x".repeat(9_000), shard)),
        hasTestFailure,
        budget,
      );

      expect(body.length).toBeLessThanOrEqual(budget);
      expect(body.length).toBeGreaterThan(budget - 100);
      expect(body).toContain("sss");
      for (const shard of SHARDS) expect(body).toContain(`### 台 ${shard} —— 終了コード 1`);
    }
  });

  it("記録が 1 文字も入らなければ、載せていないことを述べる", () => {
    const body = withShardOutcomes((room) => "s".repeat(room), [ended("x".repeat(500))], true);

    expect(body.endsWith("記録は 500 文字あり、末尾の 0 文字だけを載せています。")).toBe(true);
    expect(body).not.toContain("```");
  });

  it("テスト結果の外で落ちた台の記録が短ければ、残りを集計が使う", () => {
    const body = withShardOutcomes((room) => "s".repeat(room), [ended("ログ")], false, 2_000);

    expect(body.length).toBe(2_000);
    expect(body).toContain("```text\nログ\n```");
  });

  it("本物の集計でも、落ちたテストの名前と台の終了コードを上限の中に残す", () => {
    const failures = Array.from({ length: 30 }, (_, index) => ({
      file: "a.test.ts",
      name: `ケース ${index}`,
      message: "z".repeat(3_000),
    }));
    const summary = { total: 30, failures, failedWithoutTestFailure: false };
    const body = withShardOutcomes(
      (room) => formatReport(summary, "", room),
      [ended("x".repeat(9_000))],
      true,
      2_000,
    );

    expect(body.length).toBeLessThanOrEqual(2_000);
    expect(body).toContain("`ケース 0`");
    expect(body).toContain("### 台 3/4 —— 終了コード 1");
  });

  // ----- 異常系 -----
  it("終了コードが不明な台と、記録が空の台も述べる", () => {
    const body = withShardOutcomes(() => "集計", [ended("", "2/4", "x")], true);

    expect(body).toContain("### 台 2/4 —— 終了コード 不明");
    expect(body).toContain("(その台のログが空でした)");
  });
});
