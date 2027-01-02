import { describe, expect, it } from "vitest";

import {
  COUNTED_MARKS,
  countOf,
  isSubstantive,
  MARK_ORDER,
  markAt,
  NO_WINDOWS_MESSAGE,
  toAnomalies,
  toPhases,
  type WindowMarks,
} from "./phases";

/** 打刻の並びから窓を組み立てる。値は epoch(秒)。 */
function windowOf(marks: Record<string, readonly number[]>): WindowMarks {
  return { id: "w1-test", marks };
}

describe("toPhases", () => {
  it("異なる対象の打刻と未帰属の打刻を区間としてつながない", () => {
    const phases = toPhases({
      id: "w1-test",
      marks: { openedAt: [100], implStartedAt: [110, 130], commitAt: [120, 150], closedAt: [180] },
      phaseTargets: {
        "issue:21": { implStartedAt: [110], commitAt: [150] },
        "pr:42": { implStartedAt: [130], commitAt: [120] },
      },
    });
    expect(phases).toEqual([
      {
        target: "issue:21",
        name: "implStartedAt → commitAt",
        from: "implStartedAt",
        to: "commitAt",
        seconds: 40,
      },
      {
        target: "pr:42",
        name: "implStartedAt → commitAt",
        from: "implStartedAt",
        to: "commitAt",
        seconds: -10,
      },
    ]);
  });

  // ----- 正常系 -----
  it("隣り合う打刻のあいだを区間にする", () => {
    const phases = toPhases(windowOf({ openedAt: [100], implStartedAt: [160], closedAt: [400] }));

    expect(phases).toEqual([
      { name: "openedAt → implStartedAt", from: "openedAt", to: "implStartedAt", seconds: 60 },
      { name: "implStartedAt → closedAt", from: "implStartedAt", to: "closedAt", seconds: 240 },
    ]);
  });

  it("途中の打刻が無ければ、その前後を 1 つの区間にする", () => {
    expect(toPhases(windowOf({ openedAt: [0], prOpenedAt: [90] }))).toEqual([
      { name: "openedAt → prOpenedAt", from: "openedAt", to: "prOpenedAt", seconds: 90 },
    ]);
  });

  it("繰り返し刻まれた打刻は最初の 1 つで区間を作る", () => {
    expect(toPhases(windowOf({ openedAt: [0], commitAt: [50, 70, 90] }))).toEqual([
      { name: "openedAt → commitAt", from: "openedAt", to: "commitAt", seconds: 50 },
    ]);
  });

  it("PR 公開後にレビューを始めた窓では、公開からレビューまでの区間を作る", () => {
    expect(
      toPhases(windowOf({ prOpenedAt: [100], reviewStartedAt: [173], mergedAt: [200] })),
    ).toEqual([
      {
        name: "prOpenedAt → reviewStartedAt",
        from: "prOpenedAt",
        to: "reviewStartedAt",
        seconds: 73,
      },
      { name: "reviewStartedAt → mergedAt", from: "reviewStartedAt", to: "mergedAt", seconds: 27 },
    ]);
  });

  it("PR 公開前のレビューと同じ秒に打刻されたレビューは、既定の順序で並べる", () => {
    for (const review of [90, 100]) {
      expect(toPhases(windowOf({ reviewStartedAt: [review], prOpenedAt: [100] }))).toEqual([
        {
          name: "reviewStartedAt → prOpenedAt",
          from: "reviewStartedAt",
          to: "prOpenedAt",
          seconds: 100 - review,
        },
      ]);
    }
  });

  // ----- 異常系 -----
  it("打刻が 1 つなら区間を作らない", () => {
    expect(toPhases(windowOf({ openedAt: [0] }))).toEqual([]);
  });

  it("打刻が無ければ空にする", () => {
    expect(toPhases(windowOf({}))).toEqual([]);
  });
});

describe("toAnomalies", () => {
  it("同じ対象で観測された段の間からだけ欠けた段を報告する", () => {
    expect(
      toAnomalies({
        id: "w1-test",
        marks: {
          openedAt: [100],
          implStartedAt: [120],
          commitAt: [130],
          prOpenedAt: [160],
          closedAt: [180],
        },
        phaseTargets: {
          "issue:21": { implStartedAt: [120], prOpenedAt: [160] },
          "pr:42": { commitAt: [130] },
        },
      }),
    ).toEqual([{ kind: "段が飛んでいる", detail: "issue:21 の 刻まれていない: commitAt" }]);
  });

  it("対象を越えた見かけの逆転を無視し、同じ対象内の逆転を記録する", () => {
    const window = {
      id: "w1-test",
      marks: { openedAt: [100], commitAt: [160], reviewStartedAt: [110], closedAt: [190] },
      phaseTargets: {
        "issue:21": { commitAt: [160], reviewStartedAt: [150] },
        "pr:42": { reviewStartedAt: [110] },
      },
    };
    const reversal = {
      kind: "順序が逆",
      detail: "issue:21 の reviewStartedAt が commitAt より早い（10 秒）",
    };
    expect(toAnomalies(window)).toEqual([reversal]);
    expect(
      toAnomalies({
        ...window,
        marks: { openedAt: [100], commitAt: [160], reviewStartedAt: [110] },
      }),
    ).toEqual([
      { kind: "窓が開いたまま", detail: "closedAt がない。集計の対象は閉じた窓だけ" },
      reversal,
    ]);
  });

  // ----- 正常系 -----
  it("順序どおりに閉じた窓は所見を出さない", () => {
    expect(
      toAnomalies(windowOf({ openedAt: [0], implStartedAt: [10], commitAt: [20], closedAt: [30] })),
    ).toEqual([]);
  });

  it.each([{ review: [173] }, { review: [] }])(
    "レビューが公開後または省略された窓 $review は所見を出さない",
    ({ review }) => {
      expect(
        toAnomalies(
          windowOf({
            openedAt: [0],
            commitAt: [30],
            prOpenedAt: [100],
            reviewStartedAt: review,
            mergedAt: [200],
            closedAt: [220],
          }),
        ),
      ).toEqual([]);
    },
  );

  // ----- 異常系 -----
  it("開いたままの窓を挙げる", () => {
    expect(toAnomalies(windowOf({ openedAt: [0], commitAt: [10] }))).toContainEqual({
      kind: "窓が開いたまま",
      detail: "closedAt がない。集計の対象は閉じた窓だけ",
    });
  });

  it("開始しか刻まれていない窓を挙げる", () => {
    expect(toAnomalies(windowOf({ openedAt: [0] }))).toContainEqual({
      kind: "打刻が開始だけ",
      detail: "窓は開いたが、どの段の境界も越えていない",
    });
  });

  it("開いて閉じただけの窓も、段を飛ばしたとは数えない", () => {
    const anomalies = toAnomalies(windowOf({ openedAt: [0], closedAt: [10] }));

    expect(anomalies.map((a) => a.kind)).toEqual(["打刻が開始だけ"]);
  });

  it("順序が逆の打刻を、差とともに挙げる", () => {
    expect(
      toAnomalies(windowOf({ openedAt: [100], implStartedAt: [40], closedAt: [200] })),
    ).toContainEqual({ kind: "順序が逆", detail: "implStartedAt が openedAt より早い（60 秒）" });
  });

  it("公開後レビューの窓でも、マージとレビューの逆転は報告する", () => {
    expect(
      toAnomalies(windowOf({ prOpenedAt: [100], reviewStartedAt: [173], mergedAt: [170] })),
    ).toContainEqual({ kind: "順序が逆", detail: "mergedAt が reviewStartedAt より早い（3 秒）" });
  });

  it("刻まれた範囲の途中で飛んだ段を挙げる", () => {
    expect(
      toAnomalies(windowOf({ openedAt: [0], prOpenedAt: [50], closedAt: [60] })),
    ).toContainEqual({
      kind: "段が飛んでいる",
      detail: "刻まれていない: planApprovedAt / implStartedAt / commitAt",
    });
  });

  it("刻まれた範囲の外側は飛んだと数えない", () => {
    const anomalies = toAnomalies(windowOf({ openedAt: [0], implStartedAt: [10], closedAt: [20] }));

    expect(anomalies.filter((a) => a.kind === "段が飛んでいる")).toEqual([]);
  });
});

describe("countOf", () => {
  // ----- 正常系 -----
  it("刻まれた回数を返す", () => {
    expect(countOf(windowOf({ commitAt: [1, 2, 3] }), "commitAt")).toBe(3);
  });

  // ----- 異常系 -----
  it("刻まれていなければ 0 を返す", () => {
    expect(countOf(windowOf({}), "commitAt")).toBe(0);
  });
});

describe("MARK_ORDER", () => {
  // ----- 正常系 -----
  it("窓の開閉で挟まれている", () => {
    expect(MARK_ORDER[0]).toBe("openedAt");
    expect(MARK_ORDER.at(-1)).toBe("closedAt");
  });
});

describe("NO_WINDOWS_MESSAGE", () => {
  // ----- 正常系 -----
  it("0 件が「異常なし」ではないことを述べる", () => {
    expect(NO_WINDOWS_MESSAGE).toContain("1 件もありません");
  });
});

describe("markAt", () => {
  // ----- 正常系 -----
  it("繰り返し刻まれた打刻は最初の 1 つを返す", () => {
    expect(markAt(windowOf({ commitAt: [10, 20, 30] }), "commitAt")).toBe(10);
  });

  // ----- 異常系 -----
  it("刻まれていなければ null を返す", () => {
    expect(markAt(windowOf({}), "commitAt")).toBeNull();
  });
});

describe("COUNTED_MARKS", () => {
  // ----- 正常系 -----
  it("窓の開閉を数えない", () => {
    expect(COUNTED_MARKS).not.toContain("openedAt");
    expect(COUNTED_MARKS).not.toContain("closedAt");
  });
});

describe("isSubstantive", () => {
  // ----- 正常系 -----
  it("段の境界を越えた窓を通す", () => {
    expect(isSubstantive(windowOf({ openedAt: [0], commitAt: [10] }))).toBe(true);
  });

  // ----- 異常系 -----
  it("開いて閉じただけの窓を通さない", () => {
    expect(isSubstantive(windowOf({ openedAt: [0], closedAt: [10] }))).toBe(false);
  });

  it("打刻が無い窓を通さない", () => {
    expect(isSubstantive(windowOf({}))).toBe(false);
  });
});
