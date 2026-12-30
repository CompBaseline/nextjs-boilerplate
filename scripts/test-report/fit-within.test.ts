import { describe, expect, it } from "vitest";

import { type Draft, fitWithin } from "./fit-within";
import { describeReport, describeUndecided, type Failure } from "./format";
import { withShardOutcomes } from "./shard-outcome";

/** 桁と注記の有無が変わる境目を跨ぐ件数。長さの違う名前と、記号を含む名前を混ぜる。 */
const FAILURES: readonly Failure[] = Array.from({ length: 12 }, (_, index) => ({
  file: `${index}.test.ts`,
  name: index % 3 === 0 ? `\`記号\` ${index}` : "名".repeat(index * 4 + 1),
  message: index % 2 === 0 ? "短い" : "z".repeat(index * 15),
}));

/** 記録が無い台、注記より短い台、長い台、囲みの記号が続く台。 */
const SHARDS = ["", "x", "y".repeat(400), "`".repeat(120)].map((tail, index) => ({
  shard: `${index + 1}/4`,
  exitCode: index + 1,
  tail,
}));

const failing = describeReport(
  { total: 20, failures: FAILURES, failedWithoutTestFailure: false },
  "",
);
const failingOnShards = withShardOutcomes(failing, SHARDS, true);
const passing = { total: 20, failures: [], failedWithoutTestFailure: false };
const short = describeReport(passing, "w".repeat(300), {
  exitCode: 1,
  shortfalls: Array.from({ length: 12 }, (_, index) => ({
    file: `src/${"a".repeat(index * 5)}.ts`,
    lines: [index + 1],
    branches: [],
    functions: [],
  })),
});

/** 載せうる形のすべて。 */
function shapesOf({ count, hasNames }: Draft) {
  return Array.from({ length: count + 1 }, (_, details) =>
    Array.from({ length: hasNames ? count - details + 1 : 1 }, (__, names) => ({ details, names })),
  ).flat();
}

/** 詳しく載せた件数、名前だけの件数、件数にまとめた件数。 */
function countsOf(text: string) {
  const [sections = "", list = ""] = text.split(/^載せきれなかった \d+ 件の名前:$/m);
  const rows = list.match(/^- `.*$/gm) ?? [];

  return {
    details: (sections.match(/^### `/gm) ?? []).length,
    names: rows.length,
    rest: Number(/^- ほか (\d+) 件$/m.exec(list)?.[1] ?? 0),
  };
}

/** 上限を 1 字から、全部が載る長さまで、1 字ずつ動かした結果。 */
function sweepOf(draft: Draft) {
  const whole = `${draft.write({ details: draft.count, names: 0, log: Number.MAX_SAFE_INTEGER })}\n`;
  const results = Array.from({ length: whole.length }, (_, index) => ({
    limit: index + 1,
    text: fitWithin(draft, index + 1),
  }));
  const first = results.findIndex(({ text }) => text !== undefined);

  return { whole, tooSmall: results.slice(0, first), fitted: results.slice(first) };
}

const swept = new Map<Draft, ReturnType<typeof sweepOf>>();

/** 同じ報告を何度も動かさないよう、結果を使い回す。 */
function sweep(draft: Draft) {
  const known = swept.get(draft) ?? sweepOf(draft);
  swept.set(draft, known);

  return known;
}

const CASES: readonly (readonly [string, Draft, RegExp, number])[] = [
  ["落ちたテスト", failing, /^全 20 件中 \*\*12 件が失敗\*\*/, 0],
  ["落ちたテストと台", failingOnShards, /^全 20 件中 \*\*12 件が失敗\*\*/, SHARDS.length],
  ["カバレッジの不足", short, /足りないのは 12 ファイルです/, 0],
  [
    "カバレッジの不足と台",
    withShardOutcomes(short, SHARDS, false),
    /足りないのは 12 ファイルです/,
    SHARDS.length,
  ],
  [
    "通ったテストと台",
    withShardOutcomes(describeReport(passing, ""), SHARDS, false),
    /全 20 件のテストが通りました/,
    SHARDS.length,
  ],
  ["決められない結果", describeUndecided(["理由"], "v".repeat(300)), /^理由$/m, 0],
];

describe("fitWithin", () => {
  // ----- 正常系 -----
  it.each(CASES)("%sは、上限が足りれば全部を載せる", (_name, draft) => {
    const { whole } = sweep(draft);

    expect(fitWithin(draft, 44_000)).toBe(whole);
    expect(fitWithin(draft, whole.length)).toBe(whole);
  });

  // ----- 境界値 -----
  it.each(CASES)(
    "%sは、どの上限でも、集計と終了コードを残して収まる",
    (_name, draft, tally, shards) => {
      const { tooSmall, fitted } = sweep(draft);
      const smallest = Math.min(
        ...shapesOf(draft).map((shape) => draft.write({ ...shape, log: 0 }).length + 1),
      );
      const broken = fitted.filter(
        ({ limit, text = "" }) =>
          text.length > limit ||
          !tally.test(text) ||
          (text.match(/^### 台 \d\/4 —— 終了コード \d$/gm) ?? []).length !== shards,
      );

      expect(broken).toEqual([]);
      expect(tooSmall).toHaveLength(smallest - 1);
      expect(fitted.length).toBeGreaterThan(100);
    },
  );

  it.each([
    ["台が無い", failing],
    ["台が在る", failingOnShards],
  ])("%sとき、どの上限でも、載せた件数と残りの件数の合計が落ちた件数と合う", (_name, draft) => {
    const totals = sweep(draft).fitted.map(({ text = "" }) => {
      const { details, names, rest } = countsOf(text);

      return details + names + rest;
    });

    expect(new Set(totals)).toEqual(new Set([FAILURES.length]));
  });

  it.each([
    ["台が無い", failing],
    ["台が在る", failingOnShards],
  ])("%sとき、上限を増やして、詳しい件数も、見える名前も減らない", (_name, draft) => {
    const counts = sweep(draft).fitted.map(({ text = "" }) => countsOf(text));
    const detailed = counts.map(({ details }) => details);
    // 最初の 1 件が入るようになる上限でだけ、名前の場所をその 1 件へ譲る。
    const namesOnly = counts.filter(({ details }) => details === 0).map(({ names }) => names);
    const named = counts
      .filter(({ details }) => details > 0)
      .map(({ details, names }) => details + names);

    expect(detailed).toEqual(detailed.toSorted((a, b) => a - b));
    expect(namesOnly).toEqual(namesOnly.toSorted((a, b) => a - b));
    expect(named).toEqual(named.toSorted((a, b) => a - b));
    expect(new Set(detailed).size).toBe(FAILURES.length + 1);
    expect(new Set(named).size).toBe(FAILURES.length);
  });

  it("どの上限でも、決めた順で最初に収まる形を選ぶ", () => {
    const draft = failingOnShards;
    const all = FAILURES.length;
    const shapes = [
      ...Array.from({ length: all }, (_, index) => ({ details: all - index, names: index })),
      ...Array.from({ length: all - 1 }, (_, index) => ({ details: 1, names: all - 2 - index })),
      ...Array.from({ length: all + 1 }, (_, index) => ({ details: 0, names: all - index })),
    ].map((shape) => ({ ...shape, size: draft.write({ ...shape, log: 0 }).length + 1 }));
    const wrong = sweep(draft).fitted.filter(({ limit, text = "" }) => {
      const best = shapes.find(({ size }) => size <= limit);
      const { details, names } = countsOf(text);

      return best?.details !== details || best.names !== names;
    });

    expect(wrong).toEqual([]);
  });

  it("上限がとても大きくても、全部を載せて終わる", () => {
    let written = 0;
    const draft: Draft = {
      count: 0,
      hasNames: false,
      write: () => {
        written += 1;
        if (written > 64) throw new Error("探索が終わりません");
        return "集計";
      },
    };

    expect(fitWithin(draft, Number.MAX_SAFE_INTEGER)).toBe("集計\n");
  });

  // ----- 異常系 -----
  it("いちばん少ない形も収まらなければ、undefined を返す", () => {
    expect(fitWithin(failing, 50)).toBeUndefined();
    expect(fitWithin(describeReport(passing, ""), 10)).toBeUndefined();
  });

  it("上限が数でなければ、undefined を返す", () => {
    expect(fitWithin(failing, Number.NaN)).toBeUndefined();
  });
});
