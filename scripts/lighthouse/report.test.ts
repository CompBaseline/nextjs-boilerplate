import { describe, expect, it } from "vitest";

import type { Budget, Measurement, ObservedPaint, Verdict } from "./budget";
import { paintWarning, renderFloor, renderReport } from "./report";

const LIMITS = { lcpMs: 2500, clsScore: 0.1, tbtMs: 200 };

const BUDGET: Budget = {
  runs: { count: 3, reason: "runner のゆらぎ" },
  floor: {
    screen: "not-found",
    reason: "器しか持たない",
    tbtMs: { limit: 350, reason: "床の上限" },
  },
  metrics: {
    lcpMs: { limit: LIMITS.lcpMs, reason: "good の境界" },
    clsScore: { limit: LIMITS.clsScore, reason: "good の境界" },
    tbtMs: { limit: LIMITS.tbtMs, reason: "INP の lab 代替" },
  },
  screens: {},
};

/** 最初の描画と最大の描画が同じ時刻の実測。 */
const SAME: ObservedPaint = { fcpMs: 184, lcpMs: 184, element: "h1" };

/** 判定 1 件。既定は床の画面で、予算に収まり、2 つの描画の時刻も同じ。 */
function verdict(
  name: string,
  over: Verdict["over"] = {},
  paint: ObservedPaint | null = SAME,
): Verdict {
  return {
    name,
    values: { lcpMs: 1200, clsScore: 0.02, tbtMs: 40 },
    judged: { lcpMs: 1200, clsScore: 0.02, tbtMs: 40 },
    floorTbtMs: undefined,
    paint,
    limits: LIMITS,
    over,
  };
}

/** 床を引いた判定 1 件。 */
function subtracted(over: Verdict["over"] = {}): Verdict {
  const base = verdict("home", over);

  return {
    ...base,
    values: { ...base.values, tbtMs: 254 },
    judged: { ...base.judged, tbtMs: 77 },
    floorTbtMs: 177,
  };
}

/** 床の計測 1 件。 */
function floor(shard: number | undefined, tbtMs: number): Measurement {
  return {
    name: "not-found",
    values: { lcpMs: 2200, clsScore: 0, tbtMs },
    paint: null,
    ...(shard === undefined ? {} : { shard }),
  };
}

describe("renderFloor", () => {
  // ----- 正常系 -----
  it("台の順に、床の TBT を並べる", () => {
    const line = renderFloor([floor(2, 61), floor(1, 40)], BUDGET);

    expect(line).toBe("台ごとの床（`not-found` の TBT）: 1 台目 40 ms / 2 台目 61 ms");
  });

  it("床でない画面は混ぜない", () => {
    const other: Measurement = { ...floor(2, 61), name: "home" };

    expect(renderFloor([floor(1, 40), other], BUDGET)).not.toContain("61 ms");
  });

  it("床が上限ちょうどなら、印を付けない", () => {
    expect(renderFloor([floor(1, 40), floor(2, 350)], BUDGET)).not.toContain("❌");
  });

  // ----- 異常系 -----
  it("上限を超えた床にだけ、印と上限を付ける", () => {
    expect(renderFloor([floor(1, 40), floor(2, 360)], BUDGET)).toBe(
      "台ごとの床（`not-found` の TBT）: 1 台目 40 ms / 2 台目 ❌ 360 ms / 350 ms",
    );
  });

  it("割らなかった実行では出さない", () => {
    expect(renderFloor([floor(undefined, 40), floor(undefined, 61)], BUDGET)).toBe("");
  });

  it("床が 1 台ぶんしか無ければ、見比べる相手が居ないので出さない", () => {
    expect(renderFloor([floor(1, 40)], BUDGET)).toBe("");
  });
});

describe("paintWarning", () => {
  const NO_PAINT =
    "⚠️ 実測の描画を、どの画面でも取れませんでした。Lighthouse の結果の形が変わっていないか、確かめてください。";
  const NO_ELEMENT =
    "⚠️ 最大の描画の要素を、どの画面でも取れませんでした。Lighthouse の結果の形が変わっていないか、確かめてください。";
  const TIMES_ONLY: ObservedPaint = { ...SAME, element: null };

  // ----- 正常系 -----
  it.each([
    ["どの画面でも取れた", [SAME, SAME]],
    ["1 画面だけ、時刻も要素も取れなかった", [null, SAME]],
    ["1 画面だけ、要素を取れなかった", [TIMES_ONLY, SAME]],
    ["画面が 1 つも無い", []],
  ])("%sなら、警告しない", (_, paints) => {
    expect(paintWarning(paints.map((paint) => verdict("home", {}, paint)))).toBe("");
  });

  // ----- 異常系 -----
  it.each([
    ["どの画面でも、時刻も要素も取れなかった", [null, null], NO_PAINT],
    ["どの画面でも、要素だけを取れなかった", [TIMES_ONLY, TIMES_ONLY], NO_ELEMENT],
    ["時刻は一部の画面で取れたが、要素はどの画面でも取れなかった", [null, TIMES_ONLY], NO_ELEMENT],
  ])("%sなら、1 行で警告する", (_, paints, expected) => {
    expect(paintWarning(paints.map((paint) => verdict("home", {}, paint)))).toBe(expected);
  });
});

describe("renderReport", () => {
  // ----- 正常系 -----
  it("値と上限を、指標ごとの列に並べる", () => {
    const report = renderReport([verdict("home")], 3);

    expect(report).toContain("| `home` | 1.20 s / 2.50 s | 0.020 / 0.100 | 40 ms / 200 ms |");
  });

  it("床を引いた TBT は、差と上限を並べ、引く前の実測を添える", () => {
    expect(renderReport([subtracted()], 3)).toContain("| 差 77 ms / 200 ms（実測 254 ms） |");
  });

  it("台ごとの床を、表の後ろへ添える", () => {
    const report = renderReport([verdict("home")], 3, "台ごとの床: 1 台目 40 ms");

    expect(report.endsWith("台ごとの床: 1 台目 40 ms")).toBe(true);
  });

  it("床の行が空なら添えない", () => {
    expect(renderReport([verdict("home")], 3).endsWith("|")).toBe(true);
  });

  it("どの画面も 2 つの描画の時刻が同じで予算に収まっていれば、実測の表を出さない", () => {
    expect(renderReport([verdict("home")], 3)).not.toContain("実測の最初の描画");
  });

  it("2 つの描画の時刻がずれた画面だけを、実測の表に載せる", () => {
    const late = verdict("mypage", {}, { fcpMs: 257.4, lcpMs: 549.6, element: "dl.grid > dd" });
    const report = renderReport([verdict("home"), late], 3);

    expect(report.split("\n").slice(-5)).toEqual([
      "最初の描画と最大の描画の時刻です。2 つがずれた画面、LCP が上限を超えた画面、実測に読めない所のある画面を載せます。",
      "",
      "| 画面 | 実測の最初の描画 | 実測の最大の描画 | 対象の要素 |",
      "| --- | --- | --- | --- |",
      "| `mypage` | 257 ms | 550 ms | `dl.grid > dd` |",
    ]);
  });

  it("実測の表は、台ごとの床の後ろに置く", () => {
    const late = verdict("mypage", {}, { fcpMs: 257, lcpMs: 550, element: "dd" });
    const report = renderReport([late], 3, "台ごとの床: 1 台目 40 ms");

    expect(report).toMatch(/台ごとの床: 1 台目 40 ms\n[\s\S]*実測の最初の描画/);
  });

  it("何回の中央値かを添える", () => {
    expect(renderReport([verdict("home")], 5)).toContain("5 回ずつ計測した中央値");
  });

  it("画面が 1 つも無ければ、見出しだけでデータ行を持たない", () => {
    const report = renderReport([], 3);

    expect(report).toContain("| 画面 | LCP | CLS | TBT |");
    expect(report).not.toContain("| `");
  });

  // ----- 異常系 -----
  it("TBT の超過は ms のまま量を添えて印を付ける", () => {
    expect(renderReport([verdict("heavy", { tbtMs: 300 })], 3)).toContain(
      "❌ 40 ms / 200 ms（+300 ms）",
    );
  });

  it("床を引いた TBT の超過は、量と実測を並べて添える", () => {
    expect(renderReport([subtracted({ tbtMs: 30 })], 3)).toContain(
      "| ❌ 差 77 ms / 200 ms（+30 ms、実測 254 ms） |",
    );
  });

  it("LCP の超過は秒へ換算して量を添える", () => {
    expect(renderReport([verdict("heavy", { lcpMs: 500 })], 3)).toContain(
      "❌ 1.20 s / 2.50 s（+0.50 s）",
    );
  });

  it("CLS の超過は小数のまま量を添える", () => {
    expect(renderReport([verdict("heavy", { clsScore: 0.05 })], 3)).toContain(
      "❌ 0.020 / 0.100（+0.050）",
    );
  });

  it("LCP が超えた画面は、2 つの描画の時刻が同じでも、実測の表に載せる", () => {
    expect(renderReport([verdict("heavy", { lcpMs: 500 })], 3)).toContain(
      "| `heavy` | 184 ms | 184 ms | `h1` |",
    );
  });

  it("LCP のほかの指標が超えただけの画面は、実測の表に載せない", () => {
    expect(renderReport([verdict("heavy", { tbtMs: 300 })], 3)).not.toContain("実測の最初の描画");
  });

  it("実測を読めなかった画面は、読めなかったと示す", () => {
    expect(renderReport([verdict("home", {}, null)], 3)).toContain(
      "| `home` | 取れませんでした | 取れませんでした | 取れませんでした |",
    );
  });

  it("どの画面でも実測を取れなければ、画面の表と実測の表の間で警告する", () => {
    const lines = renderReport([verdict("home", {}, null)], 3).split("\n");
    const warning = lines.findIndex((line) => line.startsWith("⚠️ 実測の描画を"));

    expect(warning).toBeGreaterThan(lines.findIndex((line) => line.startsWith("| 画面 | LCP")));
    expect(warning).toBeLessThan(lines.findIndex((line) => line.startsWith("| 画面 | 実測の")));
  });

  it("1 画面でも実測を取れていれば、警告を出さない", () => {
    expect(renderReport([verdict("home", {}, null), verdict("mypage")], 3)).not.toContain("⚠️");
  });

  it("対象の要素だけ読めなかった画面は、時刻を示し、要素は読めなかったと示す", () => {
    expect(renderReport([verdict("home", {}, { ...SAME, element: null })], 3)).toContain(
      "| `home` | 184 ms | 184 ms | 取れませんでした |",
    );
  });

  it.each([
    ["表の区切り", "a|b", "a_b"],
    ["改行", "a\r\nb\u2028c", "a__b_c"],
    ["コードの表記の終わり", "a`b", "a_b"],
    ["HTML のタグ", "a<img src=x>b", "a_img src_x>b"],
    ["HTML のコメント", "<!-- result:ok -->", "__-- result:ok -->"],
    ["リンク", "[a](b)", "_a__b_"],
    ["画像", "![a](b)", "__a__b_"],
    ["呼びかけ", "@someone", "_someone"],
    ["issue の参照", "a#12", "a_12"],
    ["URL", "https://example.com/a", "https:_/example.com/a"],
    ["逆斜線", "a\\b", "a_b"],
    ["ASCII の外の文字", "a\u202eb｜c", "a_b_c"],
  ])("要素の名前にある%sを、コードの表記の中の無害な文字に替える", (_, element, expected) => {
    const report = renderReport([verdict("home", {}, { fcpMs: 1, lcpMs: 2, element })], 3);

    expect(report.split("\n").at(-1)).toBe(`| \`home\` | 1 ms | 2 ms | \`${expected}\` |`);
  });

  it("要素の名前にある CSS の id と階層は、読める形で残す", () => {
    const element = "main > div#radix-_R_1f5_ > p.text-sm";
    const report = renderReport([verdict("home", {}, { fcpMs: 1, lcpMs: 2, element })], 3);

    expect(report).toContain(`| \`${element}\` |`);
  });

  it("要素の名前が 160 文字なら、切らない", () => {
    const element = "a".repeat(160);
    const report = renderReport([verdict("home", {}, { fcpMs: 1, lcpMs: 2, element })], 3);

    expect(report).toContain(`| \`${element}\` |`);
  });

  it("要素の名前が 160 文字を超えたら、末尾を残して切る", () => {
    const element = `x${"a".repeat(158)}h1`;
    const report = renderReport([verdict("home", {}, { fcpMs: 1, lcpMs: 2, element })], 3);

    expect(report).toContain(`| \`...${"a".repeat(158)}h1\` |`);
  });

  it("超過した画面を先に並べる", () => {
    const report = renderReport([verdict("home"), verdict("heavy", { lcpMs: 500 })], 3);

    expect(report.indexOf("`heavy`")).toBeLessThan(report.indexOf("`home`"));
  });
});
