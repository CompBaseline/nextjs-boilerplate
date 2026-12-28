import { describe, expect, it } from "vitest";

import {
  CHECKS,
  type CheckResult,
  findBroken,
  formatSummary,
  isJobId,
  type JobId,
  readOutcomes,
  type Verdict,
} from "./outcomes";

type Steps = Record<string, { outcome?: string; outputs?: Record<string, string> }>;

function allGreen(job: JobId = "static"): Steps {
  const steps: Steps = {
    "bundle-budget-scope": { outcome: "success", outputs: { relevant: "true" } },
    "dead-code-scope": { outcome: "success", outputs: { relevant: "true" } },
    "gen-drift-scope": { outcome: "success", outputs: { relevant: "true" } },
  };
  for (const { id } of CHECKS[job]) steps[id] = { outcome: "success" };
  return steps;
}

function verdictOf(id: string, overrides: Steps, job: JobId = "static"): Verdict | undefined {
  const results = readOutcomes(job, JSON.stringify({ ...allGreen(job), ...overrides }));
  return results.find((entry) => entry.id === id)?.verdict;
}

function result(id: string, verdict: Verdict, advisory = false): CheckResult {
  return { id, verdict, advisory };
}

describe("isJobId", () => {
  // --- 正常系 -------------------------------------------------------

  it.each(["static", "app-build"])("検査の一覧を持つ %s を受ける", (value) => {
    expect(isJobId(value)).toBe(true);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([undefined, "", "report", "toString"])("一覧を持たない %s を拒む", (value) => {
    expect(isJobId(value)).toBe(false);
  });
});

describe("readOutcomes", () => {
  // --- 正常系 -------------------------------------------------------

  it.each(["static", "app-build"] as const)("%s の検査の全部を、宣言の順に返す", (job) => {
    const results = readOutcomes(job, JSON.stringify(allGreen(job)));

    expect(results.map(({ id }) => id)).toEqual(CHECKS[job].map(({ id }) => id));
    expect(results.every(({ verdict }) => verdict === "success")).toBe(true);
  });

  it("失敗した検査を失敗と読む", () => {
    expect(verdictOf("lint", { lint: { outcome: "failure" } })).toBe("failure");
  });

  it.each(["dead-code", "gen-drift", "deferred-checks"])(
    "差分が届かないと答えが出た %s の skip を、対象外と読む",
    (id) => {
      expect(
        verdictOf(id, {
          [id]: { outcome: "skipped" },
          "deferred-checks-cadence": { outcome: "success", outputs: { run: "false" } },
          [`${id}-scope`]: { outcome: "success", outputs: { relevant: "false" } },
        }),
      ).toBe("out-of-scope");
    },
  );

  it("降りてよい場合が 2 つある検査は、片方に当たれば対象外と読む", () => {
    expect(
      verdictOf("deferred-checks", {
        "deferred-checks": { outcome: "skipped" },
        "deferred-checks-cadence": { outcome: "success", outputs: { run: "true" } },
        "deferred-checks-scope": { outcome: "skipped" },
      }),
    ).toBe("out-of-scope");
  });

  it("助言だけの検査に、その旨を付ける", () => {
    const advisory = readOutcomes("static", JSON.stringify(allGreen())).filter(
      (entry) => entry.advisory,
    );

    expect(advisory.map(({ id }) => id)).toEqual(["deferred-checks"]);
  });

  it("差分が届かないと答えが出た容量の計測だけを対象外と読み、残りの結論はそのまま読む", () => {
    const steps = {
      ...allGreen("app-build"),
      "bundle-budget": { outcome: "skipped" },
      "bundle-budget-scope": { outcome: "success", outputs: { relevant: "false" } },
    };

    expect(
      readOutcomes("app-build", JSON.stringify(steps)).map(({ id, verdict }) => [id, verdict]),
    ).toEqual([
      ["build", "success"],
      ["render-mode", "success"],
      ["bundle-budget", "out-of-scope"],
      ["smoke", "success"],
    ]);
  });

  // --- 異常系 -------------------------------------------------------

  it("build が失敗して後ろの検査が走らなければ、結論なしと読む", () => {
    const steps = {
      build: { outcome: "failure" },
      "render-mode": { outcome: "skipped" },
      "bundle-budget": { outcome: "skipped" },
      "bundle-budget-scope": { outcome: "success", outputs: { relevant: "true" } },
      smoke: { outcome: "skipped" },
    };

    expect(readOutcomes("app-build", JSON.stringify(steps)).map(({ verdict }) => verdict)).toEqual([
      "failure",
      "missing",
      "missing",
      "missing",
    ]);
  });

  it("容量の計測は、対象かどうかの判定が失敗したら、結論なしと読む", () => {
    expect(
      verdictOf(
        "bundle-budget",
        {
          "bundle-budget": { outcome: "skipped" },
          "bundle-budget-scope": { outcome: "failure", outputs: { relevant: "false" } },
        },
        "app-build",
      ),
    ).toBe("missing");
  });

  it("steps に無い検査は、結論なしと読む", () => {
    const { typecheck: _absent, ...steps } = allGreen();

    const results = readOutcomes("static", JSON.stringify(steps));

    expect(results.find(({ id }) => id === "typecheck")?.verdict).toBe("missing");
  });

  it.each([
    ["降りない検査が skip された", "typecheck", { typecheck: { outcome: "skipped" } }],
    ["検査が打ち切られた", "lint", { lint: { outcome: "cancelled" } }],
    [
      "対象かどうかの判定が失敗した",
      "dead-code",
      {
        "dead-code": { outcome: "skipped" },
        "dead-code-scope": { outcome: "failure", outputs: { relevant: "false" } },
      },
    ],
    ["対象だと答えが出たのに skip された", "gen-drift", { "gen-drift": { outcome: "skipped" } }],
    [
      "対象かどうかの判定が答えを出していない",
      "gen-drift",
      { "gen-drift": { outcome: "skipped" }, "gen-drift-scope": { outcome: "success" } },
    ],
  ])("%sときは、結論なしと読む", (_name, id, overrides) => {
    expect(verdictOf(id, overrides)).toBe("missing");
  });

  it.each(["null", "[]", '"steps"'])("object でない %s は例外にする", (source) => {
    expect(() => readOutcomes("static", source)).toThrow("steps が object として読めません");
  });

  it("JSON として読めない文字列は例外にする", () => {
    expect(() => readOutcomes("static", "")).toThrow(SyntaxError);
  });
});

describe("findBroken", () => {
  // --- 正常系 -------------------------------------------------------

  it("通過と対象外は、job を落とさない", () => {
    expect(findBroken([result("lint", "success"), result("dead-code", "out-of-scope")])).toEqual(
      [],
    );
  });

  it("助言だけの検査は、失敗しても結論が無くても job を落とさない", () => {
    expect(findBroken([result("a", "failure", true), result("b", "missing", true)])).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it("失敗と結論なしを、どちらも挙げる", () => {
    const failed = result("lint", "failure");
    const missing = result("typecheck", "missing");

    expect(findBroken([failed, result("md-lint", "success"), missing])).toEqual([failed, missing]);
  });
});

describe("formatSummary", () => {
  it("検査ごとに 1 行の表にし、助言だけの検査にはその旨を書く", () => {
    const summary = formatSummary([
      result("lint", "success"),
      result("typecheck", "failure"),
      result("dead-code", "out-of-scope"),
      result("md-lint", "missing"),
      result("deferred-checks", "failure", true),
    ]);

    expect(summary).toBe(
      [
        "| 検査 | 結論 |",
        "| --- | --- |",
        "| lint | ✅ 通過 |",
        "| typecheck | ❌ 失敗 |",
        "| dead-code | ⏭️ 対象外 |",
        "| md-lint | ❌ 結論なし（走っていない） |",
        "| deferred-checks（助言） | ❌ 失敗 |",
        "",
      ].join("\n"),
    );
  });
});
