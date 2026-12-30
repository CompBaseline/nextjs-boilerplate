import { describe, expect, it } from "vitest";

import {
  type Budget,
  hasFailure,
  judge,
  limitsFor,
  type Measurement,
  missingScreens,
  overFloors,
  parseBudget,
  parseMeasurements,
} from "./budget";

const BUDGET: Budget = {
  runs: { count: 3, reason: "runner のゆらぎ" },
  floor: {
    screen: "not-found",
    reason: "器しか持たない",
    tbtMs: { limit: 350, reason: "床の上限" },
  },
  metrics: {
    lcpMs: { limit: 2500, reason: "good の境界" },
    clsScore: { limit: 0.1, reason: "good の境界" },
    tbtMs: { limit: 200, reason: "INP の lab 代替" },
  },
  screens: {},
};

/** 予算に収まる計測。 */
function measurement(name: string, values: Partial<Measurement["values"]> = {}): Measurement {
  return { name, values: { lcpMs: 1000, clsScore: 0.01, tbtMs: 50, ...values }, paint: null };
}

/** 同じ台で測った床。TBT を指定しなければ、引いても値が変わらない。 */
function floorOf(tbtMs = 0, rest: Partial<Measurement> = {}): Measurement {
  return { ...measurement("not-found", { tbtMs }), ...rest };
}

const YAML = [
  "lighthouse:",
  "  runs:",
  "    count: 3",
  "    reason: runner のゆらぎ",
  "  floor:",
  "    screen: not-found",
  "    reason: 器しか持たない",
  "    tbtMs:",
  "      limit: 350",
  "      reason: 床の上限",
  "  metrics:",
  "    lcpMs:",
  "      limit: 2500",
  "      reason: good の境界",
  "    clsScore:",
  "      limit: 0.1",
  "      reason: good の境界",
  "    tbtMs:",
  "      limit: 200",
  "      reason: INP の lab 代替",
  "  screens: {}",
].join("\n");

describe("parseBudget", () => {
  // ----- 正常系 -----
  it("試行回数と指標ごとの上限を読む", () => {
    expect(parseBudget(YAML)).toEqual(BUDGET);
  });

  it("画面ごとの緩和は一部の指標だけでも読める", () => {
    const text = YAML.replace(
      "  screens: {}",
      [
        "  screens:",
        "    heavy:",
        "      tbtMs:",
        "        limit: 400",
        "        reason: 重い",
      ].join("\n"),
    );

    expect(parseBudget(text).screens).toEqual({
      heavy: { tbtMs: { limit: 400, reason: "重い" } },
    });
  });

  it("床の画面の宣言を読む", () => {
    expect(parseBudget(YAML).floor).toEqual({
      screen: "not-found",
      reason: "器しか持たない",
      tbtMs: { limit: 350, reason: "床の上限" },
    });
  });

  it("client JavaScript の予算が同じファイルに居ても読める", () => {
    const text = ["routes: {}", "growth:", "  gzipKb: 10", "  reason: 幅", YAML].join("\n");

    expect(parseBudget(text).runs.count).toBe(3);
  });

  // ----- 異常系 -----
  it("根拠が空なら、その指標の reason を指して落ちる", () => {
    expect(() =>
      parseBudget(YAML.replace("      reason: good の境界", '      reason: "  "')),
    ).toThrow(/lcpMs[\s\S]*reason/);
  });

  it("上限が 0 以下なら、その指標の limit を指して落ちる", () => {
    expect(() => parseBudget(YAML.replace("      limit: 2500", "      limit: 0"))).toThrow(
      /lcpMs[\s\S]*limit/,
    );
  });

  it("試行回数が整数でなければ、count を指して落ちる", () => {
    expect(() => parseBudget(YAML.replace("    count: 3", "    count: 2.5"))).toThrow(
      /runs[\s\S]*count/,
    );
  });

  it("試行回数が 0 以下なら、count を指して落ちる", () => {
    expect(() => parseBudget(YAML.replace("    count: 3", "    count: 0"))).toThrow(
      /runs[\s\S]*count/,
    );
  });

  it("床の画面を宣言していなければ、floor を指して落ちる", () => {
    const text = YAML.replace(
      [
        "  floor:",
        "    screen: not-found",
        "    reason: 器しか持たない",
        "    tbtMs:",
        "      limit: 350",
        "      reason: 床の上限",
      ].join("\n"),
      "",
    );

    expect(() => parseBudget(text)).toThrow(/floor/);
  });

  it("床の TBT の上限を宣言していなければ、floor の tbtMs を指して落ちる", () => {
    const text = YAML.replace(
      ["    tbtMs:", "      limit: 350", "      reason: 床の上限", ""].join("\n"),
      "",
    );

    expect(() => parseBudget(text)).toThrow(/floor[\s\S]*tbtMs/);
  });

  it("床の画面の根拠が空なら、floor を指して落ちる", () => {
    expect(() =>
      parseBudget(YAML.replace("    reason: 器しか持たない", '    reason: "  "')),
    ).toThrow(/floor[\s\S]*reason/);
  });

  it("lighthouse 節そのものが無ければ、その節を指して落ちる", () => {
    expect(() => parseBudget("routes: {}")).toThrow(/lighthouse/);
  });

  it("YAML として構文が壊れていれば落ちる", () => {
    expect(() => parseBudget("lighthouse:\n  metrics: [")).toThrow();
  });
});

describe("parseMeasurements", () => {
  // ----- 正常系 -----
  it("台が書き出した計測を、同じ中身で読み戻す", () => {
    const written: Measurement[] = [
      { ...measurement("home"), shard: 1 },
      {
        ...floorOf(40, { shard: 1, control: true }),
        paint: { fcpMs: 1700, lcpMs: 1700, element: null },
      },
    ];

    expect(parseMeasurements(JSON.stringify(written), 1)).toEqual(written);
  });

  it("2 台目の結果は、2 台目のものとして受け取る", () => {
    const written = [floorOf(40, { shard: 2 })];

    expect(parseMeasurements(JSON.stringify(written), 2)).toEqual(written);
  });

  // ----- 異常系 -----
  it.each(["lcpMs", "clsScore", "tbtMs"] as const)(
    "%s が欠けていれば、その名前を指して落ちる",
    (key) => {
      const { [key]: _, ...values } = measurement("home").values;

      expect(() =>
        parseMeasurements(JSON.stringify([{ ...measurement("home"), values }]), 1),
      ).toThrow(key);
    },
  );

  it("数にならなかった値は null で届くので、落とす", () => {
    const broken = measurement("home", { tbtMs: Number.NaN });

    expect(() => parseMeasurements(JSON.stringify([broken]), 1)).toThrow(/tbtMs/);
  });

  it("JSON として壊れていれば落ちる", () => {
    expect(() => parseMeasurements("[", 1)).toThrow(SyntaxError);
  });

  it("別の台の計測が混ざっていれば、画面と台を挙げて落ちる", () => {
    const written = [floorOf(40, { shard: 1 }), floorOf(40, { shard: 2 })];

    expect(() => parseMeasurements(JSON.stringify(written), 1)).toThrow(
      /1 台目.*not-found（2 台目）/,
    );
  });

  it("2 台目の結果に 1 台目の計測だけが入っていても落ちる", () => {
    const written = [floorOf(40, { shard: 1 })];

    expect(() => parseMeasurements(JSON.stringify(written), 2)).toThrow(
      /2 台目.*not-found（1 台目）/,
    );
  });

  it("どの台が測ったかを持たない計測は、受け取らない", () => {
    expect(() => parseMeasurements(JSON.stringify([measurement("home")]), 1)).toThrow(/別の台/);
  });
});

describe("limitsFor", () => {
  // ----- 正常系 -----
  it("緩和の無い画面には既定がそのまま効く", () => {
    expect(limitsFor(BUDGET, "home")).toEqual({ lcpMs: 2500, clsScore: 0.1, tbtMs: 200 });
  });

  it("緩和を宣言した指標だけが差し替わる", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { heavy: { tbtMs: { limit: 400, reason: "重い" } } },
    };

    expect(limitsFor(budget, "heavy")).toEqual({ lcpMs: 2500, clsScore: 0.1, tbtMs: 400 });
  });

  it("床の画面の TBT には、床の上限が効く", () => {
    expect(limitsFor(BUDGET, "not-found")).toEqual({ lcpMs: 2500, clsScore: 0.1, tbtMs: 350 });
  });

  it("3 指標すべてを緩和した画面はどれも差し替わる", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: {
        heavy: {
          lcpMs: { limit: 4000, reason: "重い" },
          clsScore: { limit: 0.2, reason: "重い" },
          tbtMs: { limit: 400, reason: "重い" },
        },
      },
    };

    expect(limitsFor(budget, "heavy")).toEqual({ lcpMs: 4000, clsScore: 0.2, tbtMs: 400 });
  });
});

describe("judge", () => {
  // ----- 正常系 -----
  it("予算に収まっていれば超過を持たない", () => {
    expect(judge([measurement("home"), floorOf()], BUDGET)[0]?.over).toEqual({});
  });

  it("TBT は、床を引いた差が上限ちょうどなら超過にしない", () => {
    const verdict = judge([measurement("home", { tbtMs: 300 }), floorOf(100)], BUDGET)[0];

    expect(verdict).toMatchObject({ judged: { tbtMs: 200 }, floorTbtMs: 100, over: {} });
  });

  it("引く前の値も、判定に残す", () => {
    const verdict = judge([measurement("home", { tbtMs: 300 }), floorOf(100)], BUDGET)[0];

    expect(verdict?.values.tbtMs).toBe(300);
  });

  it("床より軽い画面の差は、負のまま残す", () => {
    const verdict = judge([measurement("home", { tbtMs: 50 }), floorOf(80)], BUDGET)[0];

    expect(verdict?.judged.tbtMs).toBe(-30);
  });

  it("TBT のほかの指標からは、床を引かない", () => {
    const verdict = judge([measurement("home"), floorOf(100)], BUDGET)[0];

    expect(verdict?.judged).toMatchObject({ lcpMs: 1000, clsScore: 0.01 });
  });

  it("別の台の床ではなく、同じ台の床を引く", () => {
    const measurements = [
      { ...measurement("home", { tbtMs: 300 }), shard: 1 },
      { ...measurement("reports", { tbtMs: 300 }), shard: 2 },
      floorOf(40, { shard: 1 }),
      floorOf(90, { shard: 2, control: true }),
    ];

    expect(
      judge(measurements, BUDGET, [1, 2]).map(({ floorTbtMs, judged }) => [
        floorTbtMs,
        judged.tbtMs,
      ]),
    ).toEqual([
      [40, 260],
      [90, 210],
      [undefined, 40],
    ]);
  });

  it("床の画面そのものは、引く前の値を床の上限と比べる", () => {
    expect(judge([floorOf(350)], BUDGET)[0]).toMatchObject({
      judged: { tbtMs: 350 },
      floorTbtMs: undefined,
      over: {},
    });
  });

  it("3 指標とも上限ちょうどなら超過にしない", () => {
    expect(
      judge([measurement("home", { lcpMs: 2500, clsScore: 0.1, tbtMs: 200 }), floorOf()], BUDGET)[0]
        ?.over,
    ).toEqual({});
  });

  it("機械の速さを読むためだけの計測は判定しない", () => {
    const control = floorOf(9999, { control: true });

    expect(judge([measurement("home"), control], BUDGET).map((v) => v.name)).toEqual(["home"]);
  });

  it("その画面へ効いた上限を判定に添える", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { heavy: { tbtMs: { limit: 400, reason: "重い" } } },
    };

    expect(judge([measurement("heavy", { tbtMs: 300 }), floorOf()], budget)[0]).toMatchObject({
      limits: { tbtMs: 400 },
      over: {},
    });
  });

  // ----- 異常系 -----
  it("超過した指標だけが、超えた量とともに現れる", () => {
    const verdict = judge([measurement("home", { lcpMs: 3000 }), floorOf()], BUDGET)[0];

    expect(verdict?.over).toEqual({ lcpMs: 500 });
  });

  it("3 指標が同時に超えれば 3 つとも現れる", () => {
    const verdict = judge(
      [measurement("home", { lcpMs: 3500, clsScore: 0.3, tbtMs: 500 }), floorOf()],
      BUDGET,
    )[0];

    expect(verdict?.over.lcpMs).toBe(1000);
    expect(verdict?.over.tbtMs).toBe(300);
    // 小数の引き算で生じる誤差は許容する。
    expect(verdict?.over.clsScore).toBeCloseTo(0.2, 10);
  });

  it("緩めた画面でも、緩めた上限を超えれば現れる", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { heavy: { tbtMs: { limit: 400, reason: "重い" } } },
    };

    expect(judge([measurement("heavy", { tbtMs: 500 }), floorOf()], budget)[0]?.over).toEqual({
      tbtMs: 100,
    });
  });

  it("TBT は、床を引いた差が上限を超えた量を出す", () => {
    expect(judge([measurement("home", { tbtMs: 340 }), floorOf(100)], BUDGET)[0]?.over).toEqual({
      tbtMs: 40,
    });
  });

  it("床でない画面は、機械の速さを読む印が付いていても判定から外さない", () => {
    const marked: Measurement = { ...measurement("home", { lcpMs: 3000 }), control: true };

    expect(judge([marked, floorOf()], BUDGET)[0]?.over).toEqual({ lcpMs: 500 });
  });

  it("床の画面が床の上限を超えれば現れる", () => {
    expect(judge([floorOf(360)], BUDGET)[0]?.over).toEqual({ tbtMs: 10 });
  });

  it("割らなかった実行に床が無ければ、判定せずに落ちる", () => {
    expect(() => judge([measurement("home")], BUDGET)).toThrow(/not-found.*この実行に 0 件/);
  });

  it("その台に床が無ければ、別の台に在っても、台の番号を挙げて落ちる", () => {
    const measurements = [{ ...measurement("home"), shard: 2 }, floorOf(40, { shard: 1 })];

    expect(() => judge(measurements, BUDGET, [1])).toThrow(/not-found.*2 台目に 0 件/);
  });

  it("結果を 1 件も持たない台があれば、ほかの台がそろっていても落ちる", () => {
    const measurements = [{ ...measurement("home"), shard: 1 }, floorOf(40, { shard: 1 })];

    expect(() => judge(measurements, BUDGET, [1, 2])).toThrow(/2 台目に 0 件/);
  });

  it("計測が 1 件も無ければ、判定が空の緑にせず落ちる", () => {
    expect(() => judge([], BUDGET)).toThrow(/この実行に 0 件/);
  });

  it("床だけを測った台でも、床が 2 件あれば落ちる", () => {
    const measurements = [floorOf(40, { shard: 1 }), floorOf(90, { shard: 1, control: true })];

    expect(() => judge(measurements, BUDGET, [1])).toThrow(/1 台目に 2 件/);
  });

  it("同じ台に床が 2 件あれば、どちらも選ばずに落ちる", () => {
    const measurements = [measurement("home"), floorOf(40), floorOf(90, { control: true })];

    expect(() => judge(measurements, BUDGET)).toThrow(/2 件/);
  });
});

describe("overFloors", () => {
  // ----- 正常系 -----
  it("担当でない台の床が上限ちょうどなら空", () => {
    expect(overFloors([floorOf(350, { control: true })], BUDGET)).toEqual([]);
  });

  it("担当の台の床は、判定の側が見るので含めない", () => {
    expect(overFloors([floorOf(400)], BUDGET)).toEqual([]);
  });

  // ----- 異常系 -----
  it("担当でない台の床が上限を超えれば、その計測を返す", () => {
    const heavy = floorOf(351, { control: true, shard: 3 });

    expect(overFloors([floorOf(100, { control: true, shard: 2 }), heavy], BUDGET)).toEqual([heavy]);
  });
});

describe("hasFailure", () => {
  // ----- 正常系 -----
  it("すべて収まっていれば false", () => {
    expect(hasFailure(judge([measurement("home"), floorOf()], BUDGET))).toBe(false);
  });

  it("判定が 1 つも無ければ false", () => {
    expect(hasFailure([])).toBe(false);
  });

  // ----- 異常系 -----
  it("1 画面でも超えていれば true", () => {
    expect(
      hasFailure(
        judge([measurement("home"), measurement("heavy", { tbtMs: 900 }), floorOf()], BUDGET),
      ),
    ).toBe(true);
  });
});

describe("missingScreens", () => {
  // ----- 正常系 -----
  it("緩和を持つ画面が測られていれば空", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { heavy: { tbtMs: { limit: 400, reason: "重い" } } },
    };

    expect(missingScreens([measurement("heavy")], budget)).toEqual([]);
  });

  it("緩和を持つ画面が、機械の速さを読むためだけに測られていても足りたことにしない", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { "not-found": { tbtMs: { limit: 400, reason: "重い" } } },
    };
    const control: Measurement = { ...measurement("not-found"), control: true };

    expect(missingScreens([control], budget)).toEqual(["not-found"]);
  });

  // ----- 異常系 -----
  it("緩和だけが残って実体が居なければ、その名前を返す", () => {
    const budget: Budget = {
      ...BUDGET,
      screens: { gone: { tbtMs: { limit: 400, reason: "重い" } } },
    };

    expect(missingScreens([measurement("home")], budget)).toEqual(["gone"]);
  });
});
