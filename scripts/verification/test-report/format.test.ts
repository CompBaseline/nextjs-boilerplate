import { describe, expect, it } from "vitest";

import { parseSpecs } from "../../lib/playwright-report";

import { type Draft, fitWithin } from "./fit-within";
import {
  codeBlock,
  codeSpan,
  collectPlaywrightFailures,
  collectVitestFailures,
  describeReport,
  describeUndecided,
  type Summary,
  summarise,
  tailWriter,
  type VitestReport,
} from "./format";

/** 見分けられなかったら本文を組む前に落とす。テスト側で `!` を書かないため。 */
function summariseOf(report: unknown): Summary {
  const summary = summarise(JSON.stringify(report));
  if (!summary) throw new Error("レポートの形を見分けられませんでした");
  return summary;
}

/** 報告を、`budget` 字までの本文にする。終わりの改行は数えない。 */
function bodyOf(draft: Draft, budget: number): string {
  const text = fitWithin(draft, budget + 1);
  if (text === undefined) throw new Error("上限に収まりません");
  return text.slice(0, -1);
}

function reportOf(
  summary: Summary,
  tailLog: string,
  budget = 40_000,
  run?: Parameters<typeof describeReport>[2],
): string {
  return bodyOf(describeReport(summary, tailLog, run), budget);
}

function undecidedOf(reasons: readonly string[], tailLog: string, budget = 40_000): string {
  return bodyOf(describeUndecided(reasons, tailLog), budget);
}

/** 上限の検査で使う、同じ大きさの失敗を任意件数持つ要約。 */
function manyFailures(count: number): Summary {
  return {
    total: count,
    failures: Array.from({ length: count }, (_, index) => ({
      file: `/repo/${index}.test.ts`,
      name: `ケース ${index}`,
      message: "y".repeat(500),
    })),
    failedWithoutTestFailure: false,
  };
}

const PASSING: VitestReport = {
  numTotalTests: 3,
  success: true,
  testResults: [
    {
      name: "/repo/a.test.ts",
      status: "passed",
      assertionResults: [{ fullName: "a > ok", status: "passed" }],
    },
  ],
};

const FAILING: VitestReport = {
  numTotalTests: 3,
  success: false,
  testResults: [
    {
      name: "/repo/a.test.ts",
      status: "failed",
      assertionResults: [
        { fullName: "a > ok", status: "passed" },
        { fullName: "a > ng", status: "failed", failureMessages: ["expected 1 to be 2"] },
      ],
    },
  ],
};

describe("collectVitestFailures", () => {
  // ----- 正常系 -----
  it("失敗したケースだけを取り出す", () => {
    expect(collectVitestFailures(FAILING)).toEqual([
      { file: "/repo/a.test.ts", name: "a > ng", message: "expected 1 to be 2" },
    ]);
  });

  it("通ったケースしかなければ空にする", () => {
    expect(collectVitestFailures(PASSING)).toEqual([]);
  });

  it("ケースへ到達せず落ちたファイルを拾う", () => {
    const report: VitestReport = {
      testResults: [
        {
          name: "/repo/b.test.ts",
          status: "failed",
          message: "Cannot find module",
          assertionResults: [],
        },
      ],
    };

    expect(collectVitestFailures(report)).toEqual([
      { file: "/repo/b.test.ts", name: "(ケースへ到達せず)", message: "Cannot find module" },
    ]);
  });

  // ----- 異常系 -----
  it("理由が記録されていない失敗も落とさない", () => {
    const report: VitestReport = {
      testResults: [
        {
          name: "/repo/c.test.ts",
          status: "failed",
          assertionResults: [{ fullName: "c", status: "failed" }],
        },
      ],
    };

    expect(collectVitestFailures(report)[0]?.message).toBe("(理由の記録なし)");
  });

  it("空のレポートで落ちない", () => {
    expect(collectVitestFailures({})).toEqual([]);
  });

  it("名前を持たないケースを、欠けた場所を名指しして残す", () => {
    const report: VitestReport = {
      testResults: [
        { name: "/repo/e.test.ts", status: "failed", assertionResults: [{ status: "failed" }] },
      ],
    };

    expect(collectVitestFailures(report)[0]?.name).toBe("(不明なケース)");
  });

  it("名前も文言も持たないファイルの失敗を残す", () => {
    const report: VitestReport = { testResults: [{ status: "failed", assertionResults: [] }] };

    expect(collectVitestFailures(report)).toEqual([
      { file: "(不明なファイル)", name: "(ケースへ到達せず)", message: "(理由の記録なし)" },
    ]);
  });

  it("testResults が配列でなければ 0 件として読む", () => {
    expect(collectVitestFailures({ testResults: {} as never })).toEqual([]);
  });

  it("failureMessages が配列でなければ理由なしとして残す", () => {
    const report: VitestReport = {
      testResults: [
        {
          name: "/repo/d.test.ts",
          status: "failed",
          assertionResults: [
            { fullName: "d", status: "failed", failureMessages: "壊れた" as never },
          ],
        },
      ],
    };

    expect(collectVitestFailures(report)[0]?.message).toBe("(理由の記録なし)");
  });
});

describe("describeReport", () => {
  // ----- 正常系 -----
  it("全件通ったことを件数つきで述べる", () => {
    expect(reportOf(summariseOf(PASSING), "tail")).toBe("全 3 件のテストが通りました。");
  });

  it("失敗の全件と、母数に対する件数を述べる", () => {
    const body = reportOf(summariseOf(FAILING), "tail");

    expect(body).toContain("全 3 件中 **1 件が失敗**");
    expect(body).toContain("以下がその全件です");
    expect(body).toContain("a > ng");
    expect(body).toContain("expected 1 to be 2");
  });

  it("通ったケースを本文へ出さない", () => {
    expect(reportOf(summariseOf(FAILING), "tail")).not.toContain("a > ok");
  });

  // ----- 異常系 -----
  it("テストが落ちていないのに実行が失敗したら、判定を持つログを添える", () => {
    const report: VitestReport = { numTotalTests: 3, success: false, testResults: [] };
    const body = reportOf(summariseOf(report), "Unhandled Rejection");

    expect(body).toContain("実行はテスト以外の理由で失敗しています");
    expect(body).toContain("Unhandled Rejection");
  });

  it("テストが通ってもカバレッジが足りずに落ちたら、足りないファイルと行を述べる", () => {
    const body = reportOf(summariseOf(PASSING), "記録の末尾", undefined, {
      exitCode: 2,
      shortfalls: [
        { file: "src/a.ts", lines: [4, 5], branches: [], functions: [] },
        { file: "src/b.ts", lines: [], branches: [9], functions: [] },
      ],
    });

    expect(body).toBe(
      [
        "テストは全 3 件が通りましたが、**カバレッジがしきい値に届いていません**。足りないのは 2 ファイルです。",
        "",
        "- `src/a.ts`: 通っていない行 4-5",
        "- `src/b.ts`: 通っていない分岐の在る行 9",
        "",
        "記録の末尾も添えます。",
        "",
        "```text",
        "記録の末尾",
        "```",
      ].join("\n"),
    );
  });

  it("落ちた理由がどの記録にも無ければ、分からないと述べて記録の末尾を添える", () => {
    const body = reportOf(summariseOf(PASSING), "最後の行", undefined, {
      exitCode: 2,
      shortfalls: [],
    });

    expect(body).not.toContain("テストが通りました。");
    expect(body).toContain("その理由は、この報告からは分かりません");
    expect(body).toContain("最後の行");
  });

  it("実行が成功していれば、届いていない行が在っても通ったと述べる", () => {
    const body = reportOf(summariseOf(PASSING), "記録の末尾", undefined, {
      exitCode: 0,
      shortfalls: [{ file: "src/a.ts", lines: [4], branches: [], functions: [] }],
    });

    expect(body).toBe("全 3 件のテストが通りました。");
  });

  it("添える記録が長ければ、終わりの側を残して全体の長さを述べる", () => {
    const tail = `先頭の行\n${"x".repeat(9_000)}\n最後の行`;
    const body = reportOf(summariseOf(PASSING), tail, undefined, {
      exitCode: 2,
      shortfalls: [],
    });

    expect(body).toContain("最後の行");
    expect(body).not.toContain("先頭の行");
    expect(body).toContain(`記録は ${tail.length} 文字あり`);
  });

  it("テスト以外の理由で落ちたときも、本文は渡した上限に収まる", () => {
    const summary = { total: 3, failures: [], failedWithoutTestFailure: true };

    expect(reportOf(summary, "x".repeat(9_000), 2_000).length).toBeLessThanOrEqual(2_000);
  });

  it("足りないファイルが上限を超えたら、総数と載せた数を述べる", () => {
    const body = reportOf(summariseOf(PASSING), "x".repeat(9_000), 9_000, {
      exitCode: 2,
      shortfalls: Array.from({ length: 1_000 }, (_, index) => ({
        file: `src/${index}.ts`,
        lines: [1],
        branches: [],
        functions: [],
      })),
    });
    const shown = body.split("\n").filter((line) => line.startsWith("- ")).length;

    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(1_000);
    expect(body).toContain("足りないのは 1000 ファイルです");
    expect(body.length).toBeLessThanOrEqual(9_000);
    expect(body).toContain(`以下はそのうち ${shown} ファイルです`);
  });

  it("足りないファイルの 1 行だけで上限を超えるなら、その行を落とし、記録の末尾は残す", () => {
    const body = reportOf(summariseOf(PASSING), "最後の行", 2_000, {
      exitCode: 2,
      shortfalls: [
        {
          file: "src/a.ts",
          lines: Array.from({ length: 500 }, (_, index) => index * 2 + 1),
          branches: [],
          functions: [],
        },
      ],
    });

    expect(body.length).toBeLessThanOrEqual(2_000);
    expect(body).toContain("足りないのは 1 ファイルです");
    expect(body).toContain("以下はそのうち 0 ファイルです");
    expect(body).toContain("最後の行");
  });

  it("上限に収まるなら全件を出し、全件だと述べる", () => {
    const body = reportOf(manyFailures(3), "tail");

    expect(body).toContain("以下がその全件です");
    expect(body).toContain("ケース 2");
  });

  it("上限を超えたら、載せた件数と落とした件数と在処を述べる", () => {
    const body = reportOf(manyFailures(100), "tail", 2_000);

    expect(body).toContain("全 100 件中 **100 件が失敗**");
    expect(body).toContain("本文の長さの上限に達したため");
    expect(body).toContain("JSON レポート");
    expect(body).not.toContain("以下がその全件です");
    // 上限そのものに紐づける。固定値と比べると、budget を無視した実装でも通り続ける。
    expect(body.length).toBeLessThanOrEqual(2_000);
  });

  it("載せきれない失敗は、名前だけを最後に並べる", () => {
    const body = reportOf(manyFailures(10), "tail", 3_000);
    const [sections = "", names = ""] = body.split(/載せきれなかった \d+ 件の名前:/);
    const shown = sections.match(/^### /gm)?.length ?? 0;

    expect(shown).toBeGreaterThan(0);
    expect(body).toContain(`載せきれなかった ${10 - shown} 件の名前:`);
    expect(names.trim().split("\n")).toEqual(
      Array.from({ length: 10 - shown }, (_, index) => `- \`ケース ${shown + index}\``),
    );
    expect(body.length).toBeLessThanOrEqual(3_000);
  });

  it("上限ちょうどまでは全件を節で載せ、1 文字でも足りなければ名前へ回す", () => {
    const whole = reportOf(manyFailures(3), "tail");

    expect(reportOf(manyFailures(3), "tail", whole.length)).toBe(whole);
    expect(reportOf(manyFailures(3), "tail", whole.length - 1)).toContain(
      "載せきれなかった 1 件の名前:\n\n- `ケース 2`",
    );
  });

  it("名前の一覧が上限ちょうどなら名前を残し、1 文字でも足りなければ件数にする", () => {
    const failure = { file: "a.ts", name: "名".repeat(1_000), message: "z".repeat(3_000) };
    const summary = { total: 1, failures: [failure], failedWithoutTestFailure: false };
    const named = reportOf(summary, "", 1_500);

    expect(named.endsWith(`- \`${failure.name}\``)).toBe(true);
    expect(reportOf(summary, "", named.length)).toBe(named);
    expect(reportOf(summary, "", named.length - 1).endsWith("- ほか 1 件")).toBe(true);
  });

  it.each([400, 401, 777, 2_000, 5_000, 20_000])(
    "上限が %s 字なら、本文はその中に収まる",
    (budget) => {
      expect(reportOf(manyFailures(1_000), "tail", budget).length).toBeLessThanOrEqual(budget);
    },
  );

  it("名前だけでも収まらなければ、名前の途中で切らずに残りの件数を書く", () => {
    const body = reportOf(manyFailures(1_000), "tail", 2_000);
    const rows = body.split("件の名前:\n\n")[1]?.split("\n") ?? [];
    const rest = Number(/^- ほか (\d+) 件$/.exec(rows.at(-1) ?? "")?.[1]);
    const shown = body.match(/^### /gm)?.length ?? 0;

    expect(rows.slice(0, -1)).toEqual(
      Array.from({ length: rows.length - 1 }, (_, index) => `- \`ケース ${shown + index}\``),
    );
    expect(rows.length).toBeGreaterThan(10);
    expect(shown + rows.length - 1 + rest).toBe(1_000);
  });

  it("本文に余裕が在れば、長い名前も一覧に載せる", () => {
    const { failures } = manyFailures(2);
    const name = "長".repeat(90);
    const summary = {
      total: 2,
      failures: failures.map((failure, index) =>
        index === 0 ? { ...failure, message: "短い" } : { ...failure, name },
      ),
      failedWithoutTestFailure: false,
    };

    expect(reportOf(summary, "tail", 400).endsWith(`- \`${name}\``)).toBe(true);
  });

  it("名前だけで上限を超えるほど失敗が多くても、最初の 1 件は詳しく載せる", () => {
    const body = reportOf(manyFailures(5_000), "tail");

    expect(body.match(/^### /gm)).toHaveLength(1);
    expect(body).toContain("y".repeat(500));
    expect(body).toMatch(/^- ほか \d+ 件$/m);
    expect(body.length).toBeLessThanOrEqual(40_000);
  });

  it("最初の 1 件の詳細が上限に入らなければ、名前だけを並べる", () => {
    const { failures } = manyFailures(3);
    const summary = {
      total: 3,
      failures: failures.map((failure) => ({ ...failure, message: "y".repeat(3_000) })),
      failedWithoutTestFailure: false,
    };

    expect(
      reportOf(summary, "tail", 2_000).endsWith("- `ケース 0`\n- `ケース 1`\n- `ケース 2`"),
    ).toBe(true);
  });

  it("最初の 1 件の名前が上限より長ければ、件数に入れて上限を守る", () => {
    const { failures } = manyFailures(2);
    const summary = {
      total: 2,
      failures: failures.map((failure, index) =>
        index === 0 ? { ...failure, name: "長".repeat(46_000) } : failure,
      ),
      failedWithoutTestFailure: false,
    };
    const body = reportOf(summary, "tail");

    expect(body.length).toBeLessThanOrEqual(40_000);
    expect(body.endsWith("載せきれなかった 2 件の名前:\n\n- ほか 2 件")).toBe(true);
  });

  it("名前の記号を、一覧でも記法にしない", () => {
    const { failures } = manyFailures(2);
    const [first, second] = failures;
    if (!first || !second) throw new Error("失敗が 2 件ありません");
    const summary = {
      total: 2,
      failures: [first, { ...second, name: "`x` [y](z)\n# @who" }],
      failedWithoutTestFailure: false,
    };

    expect(reportOf(summary, "tail", 700)).toContain("- `` `x` [y](z) # @who ``");
  });

  it("E2E のレポートでも、載せきれない失敗の名前を並べる", () => {
    const failed = (title: string) => ({
      title,
      file: "a.spec.ts",
      ok: false,
      tests: [
        {
          status: "unexpected",
          results: [{ status: "failed", error: { message: "z".repeat(500) } }],
        },
      ],
    });
    const summary = summariseOf({
      stats: { unexpected: 3 },
      suites: [
        { title: "a", file: "a.spec.ts", specs: ["cart", "checkout", "inquiry"].map(failed) },
      ],
    });

    expect(reportOf(summary, "tail", 800)).toContain(
      "載せきれなかった 2 件の名前:\n\n- `checkout`\n- `inquiry`",
    );
  });

  it("1 件も載らない本文にはしない", () => {
    const { failures } = manyFailures(1);
    const summary = {
      total: 1,
      failures: failures.map((failure) => ({ ...failure, message: "`".repeat(100_000) })),
      failedWithoutTestFailure: false,
    };

    expect(reportOf(summary, "tail")).toContain("### `ケース 0`");
  });
});

const PW_FAILING = {
  stats: { expected: 2, unexpected: 1, flaky: 0, skipped: 0 },
  suites: [
    {
      title: "a.spec.ts",
      file: "e2e/journeys/a.spec.ts",
      specs: [{ title: "通る経路", ok: true, tests: [{ status: "expected", results: [] }] }],
      suites: [
        {
          title: "入れ子の suite",
          specs: [
            {
              title: "落ちる経路",
              file: "e2e/journeys/a.spec.ts",
              ok: false,
              tests: [
                {
                  status: "unexpected",
                  results: [
                    { status: "failed", error: { message: "Timed out waiting for locator" } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

/** レポートの実物と同じく、文字列から spec を取り出して渡す。 */
function specsOf(report: unknown) {
  return parseSpecs(JSON.stringify(report));
}

describe("collectPlaywrightFailures", () => {
  // ----- 正常系 -----
  it("入れ子の suite を降りて、落ちた test だけを拾う", () => {
    expect(collectPlaywrightFailures(specsOf(PW_FAILING), PW_FAILING)).toEqual([
      {
        file: "e2e/journeys/a.spec.ts",
        name: "落ちる経路",
        message: "Timed out waiting for locator",
      },
    ]);
  });

  it("再試行で通った flaky も落ちたものとして拾う", () => {
    const report = {
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "揺れる経路",
              file: "a.spec.ts",
              // Playwright は flaky な spec を ok: true にする。ここで足切りすると取りこぼす。
              ok: true,
              tests: [
                {
                  status: "flaky",
                  results: [{ status: "failed", error: { message: "1 度目に落ちた" } }],
                },
              ],
            },
          ],
        },
      ],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)).toEqual([
      { file: "a.spec.ts", name: "揺れる経路", message: "1 度目に落ちた" },
    ]);
  });

  it("results[].errors から複数の文言を拾い、重複を畳む", () => {
    const report = {
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "落ちる",
              file: "a.spec.ts",
              tests: [
                {
                  status: "unexpected",
                  results: [
                    {
                      error: { message: "同じ文言" },
                      errors: [{ message: "同じ文言" }, { message: "別の文言" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)[0]?.message).toBe(
      "同じ文言\n別の文言",
    );
  });

  it("spec の外で落ちたものを errors から拾う", () => {
    const report = { suites: [], errors: [{ message: "config を読めませんでした" }] };

    expect(collectPlaywrightFailures(specsOf(report), report)).toEqual([
      { file: "(spec の外)", name: "(実行系の失敗)", message: "config を読めませんでした" },
    ]);
  });

  // ----- 異常系 -----
  it("通った spec しかなければ空にする", () => {
    const report = {
      suites: [{ specs: [{ title: "ok", tests: [{ status: "expected", results: [] }] }] }],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)).toEqual([]);
  });

  it("欠けだらけの spec でも落とさず、欠けた場所を名指しする", () => {
    const report = {
      suites: [{ specs: [{ tests: [{ status: "unexpected" }] }] }],
      errors: [{}],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)).toEqual([
      { file: "(不明なファイル)", name: "(不明なケース)", message: "(理由の記録なし)" },
      { file: "(spec の外)", name: "(実行系の失敗)", message: "(理由の記録なし)" },
    ]);
  });

  it("error も errors も持たない result を理由なしとして残す", () => {
    const report = {
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "落ちる",
              file: "a.spec.ts",
              tests: [{ status: "unexpected", results: [{ status: "failed" }] }],
            },
          ],
        },
      ],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)[0]?.message).toBe("(理由の記録なし)");
  });

  it("文言が文字列でない error を落とし、生きた文言だけ残す", () => {
    const report = {
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            {
              title: "落ちる",
              file: "a.spec.ts",
              tests: [
                {
                  status: "unexpected",
                  results: [
                    {
                      error: { message: 1 },
                      errors: [{ message: null }, { message: "生きた文言" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    expect(collectPlaywrightFailures(specsOf(report), report)[0]?.message).toBe("生きた文言");
  });

  it("spec が 1 件も無くても落ちない", () => {
    expect(collectPlaywrightFailures([], {})).toEqual([]);
  });

  it("errors が配列でなければ 0 件として読み、偽の失敗を組まない", () => {
    // 文字列を反復させると 1 文字につき 1 件の失敗を捏造する。
    expect(collectPlaywrightFailures([], { errors: "oops" as never })).toEqual([]);
  });
});

describe("summarise", () => {
  // ----- 正常系 -----
  it("Vitest のレポートを見分ける", () => {
    expect(summarise(JSON.stringify(PASSING))?.total).toBe(3);
  });

  it("Playwright のレポートを見分け、母数を stats から足す", () => {
    expect(summarise(JSON.stringify(PW_FAILING))?.total).toBe(3);
    expect(summarise(JSON.stringify(PW_FAILING))?.failures).toHaveLength(1);
  });

  // ----- 異常系 -----
  it("どちらでもない形は判定できないとして undefined を返す", () => {
    expect(summarise(JSON.stringify({ hello: "world" }))).toBeUndefined();
  });

  it("オブジェクトでないものを渡されても落ちない", () => {
    expect(summarise("not json")).toBeUndefined();
    expect(summarise("null")).toBeUndefined();
  });

  it("stats を持たない Playwright のレポートを母数 0 で通す", () => {
    const summary = summarise(JSON.stringify({ suites: [] }));

    expect(summary?.total).toBe(0);
    expect(summary?.failedWithoutTestFailure).toBe(false);
  });

  it("spec が 1 件も落ちていないのに unexpected があるものを、テスト以外の失敗とする", () => {
    const summary = summarise(JSON.stringify({ stats: { unexpected: 1 }, suites: [] }));

    expect(summary?.failedWithoutTestFailure).toBe(true);
  });

  it("到達しなかったファイル分の失敗で、母数が失敗件数を下回らない", () => {
    // この下限が無いと「全 0 件中 2 件が失敗」という自分に矛盾した見出しになる。
    const report: VitestReport = {
      numTotalTests: 0,
      testResults: [
        { name: "/repo/a.test.ts", status: "failed", message: "boom", assertionResults: [] },
        { name: "/repo/b.test.ts", status: "failed", message: "boom", assertionResults: [] },
      ],
    };

    expect(summariseOf(report).total).toBe(2);
  });

  it("Playwright 側でも母数が失敗件数を下回らない", () => {
    const report = {
      stats: { expected: 0, unexpected: 0, flaky: 0, skipped: 0 },
      suites: [
        {
          file: "a.spec.ts",
          specs: [
            { title: "落ちる", file: "a.spec.ts", tests: [{ status: "unexpected", results: [] }] },
          ],
        },
      ],
    };

    expect(summariseOf(report).total).toBe(1);
  });

  it("トップレベルがオブジェクトでない JSON を判定できないとする", () => {
    expect(summarise("42")).toBeUndefined();
  });

  it("success を持たない Vitest のレポートをテスト以外の失敗にしない", () => {
    expect(summarise(JSON.stringify({ testResults: [] }))?.failedWithoutTestFailure).toBe(false);
  });
});

describe("codeBlock", () => {
  // ----- 正常系 -----
  it("バッククォートを含まない文字列を 3 つのフェンスで囲む", () => {
    expect(codeBlock("expected 1 to be 2")).toEqual(["```text", "expected 1 to be 2", "```"]);
  });

  // ----- 異常系 -----
  it("中身のフェンスより長いフェンスで囲む", () => {
    const [open, , close] = codeBlock("見出し\n```\nrm -rf /\n```");

    expect(open).toBe("````text");
    expect(close).toBe("````");
  });

  it("最長の連なりだけを見る", () => {
    expect(codeBlock("`a` ````` b")[0]).toBe("``````text");
  });

  it("端末の色付けを外し、文言は残す", () => {
    expect(codeBlock("\u001B[31mexpected 1 to be 2\u001B[39m")[1]).toBe("expected 1 to be 2");
  });

  it("上限を超える塊を、落とした量を書いた上で切る", () => {
    const body = codeBlock("x".repeat(50), 10)[1] ?? "";

    expect(body).toContain("50 文字あり、先頭 10 文字");
    expect(body.startsWith("x".repeat(10))).toBe(true);
  });
});

describe("tailWriter", () => {
  const LOG = `${"y".repeat(5_000)}おわり`;

  // ----- 正常系 -----
  it("上限までの記録は、そのまま囲む", () => {
    expect(tailWriter("記録")(2)).toEqual(["```text", "記録", "```"]);
  });

  it("上限より長い記録は、終わりの側だけを載せ、全体の長さを述べる", () => {
    expect(tailWriter(LOG)(10)).toEqual([
      "記録は 5003 文字あり、末尾の 10 文字だけを載せています。",
      "",
      "```text",
      "yyyyyyyおわり",
      "```",
    ]);
  });

  // ----- 境界値 -----
  it("1 文字も載せないときは、囲みを付けずに、載せていないことだけを述べる", () => {
    expect(tailWriter(LOG)(0)).toEqual(["記録は 5003 文字あり、末尾の 0 文字だけを載せています。"]);
  });

  it("切るとかえって長くなる短い記録は、全部を載せる", () => {
    expect(tailWriter("記録")(0)).toEqual(["```text", "記録", "```"]);
  });

  it.each([
    ["記号の無い記録", "x".repeat(200)],
    ["囲みの記号が続く記録", `${"`".repeat(90)}x${"`".repeat(90)}`],
    ["色の制御列が入れ子の記録", `${"p".repeat(100)}\u001B[\u001B[31m0m${"x".repeat(60)}`],
  ])("%sでも、載せる文字数を増やして塊が短くなることは無い", (_name, log) => {
    const sizes = Array.from({ length: 220 }, (_, kept) => tailWriter(log)(kept).join("\n").length);

    expect(sizes).toEqual(sizes.toSorted((a, b) => a - b));
  });

  // ----- 異常系 -----
  it("色の制御列は記録の全体から 1 度だけ落とし、切った後は変えない", () => {
    const tail = tailWriter(`${"p".repeat(100)}\u001B[\u001B[31m0m${"x".repeat(60)}`);

    expect(tail(64).at(-2)).toBe(`\u001B[0m${"x".repeat(60)}`);
    expect(tail(62).at(-2)).toBe(`0m${"x".repeat(60)}`);
    expect(tail(1_000).at(-2)).not.toContain("[31m");
  });

  it("囲みの記号の連なりがとても多い記録でも、末尾を載せる", () => {
    expect(tailWriter("x`".repeat(400_000))(3).slice(1)).toEqual(["", "```text", "`x`", "```"]);
  });

  it("記録が空でも、囲みを閉じる", () => {
    expect(tailWriter("")(100)).toEqual(["```text", "", "```"]);
  });
});

describe("describeUndecided", () => {
  // ----- 正常系 -----
  it("決められない理由の後ろに、記録の末尾を添える", () => {
    expect(undecidedOf(["理由"], "記録")).toBe(
      "理由\n末尾のログを添えます。\n\n```text\n記録\n```",
    );
  });

  // ----- 境界値 -----
  it("記録が長ければ、終わりの側を残して上限に収める", () => {
    const body = undecidedOf(["理由"], `${"x".repeat(9_000)}おわり`, 1_000);

    expect(body.length).toBeLessThanOrEqual(1_000);
    expect(body.endsWith("おわり\n```")).toBe(true);
  });
});

describe("codeSpan", () => {
  // 失敗も拒否も持たない変換なので、正常系だけで軸を取る。
  it("1 行のコードスパンにする", () => {
    expect(codeSpan("a > b")).toBe("`a > b`");
  });

  it("改行を潰して見出しから溢れさせない", () => {
    expect(codeSpan("先頭\n\n## 偽の見出し")).toBe("`先頭 ## 偽の見出し`");
  });

  it("中身より長いバッククォートで囲む", () => {
    expect(codeSpan("``` 閉じる ```")).toBe("```` ``` 閉じる ``` ````");
  });

  it("空の値でも空のスパンにしない", () => {
    expect(codeSpan("   ")).toBe("`(空)`");
  });

  it("mention と他スレッドへの生リンクをコードスパンの中へ閉じる", () => {
    // コードスパンの中は記法として読まれないので、通知も逆参照も起きない。
    expect(codeSpan("@someone https://github.com/o/r/issues/1")).toBe(
      "`@someone https://github.com/o/r/issues/1`",
    );
  });
});
