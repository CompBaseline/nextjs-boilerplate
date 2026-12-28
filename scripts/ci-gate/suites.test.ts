import { describe, expect, it } from "vitest";

import type { Run } from "./runs";
import { findMismatches, parseSuitesPage } from "./suites";

const RAW = {
  id: 21,
  status: "completed",
  conclusion: "success",
  app: { slug: "github-actions" },
};

function page(...suites: Record<string, unknown>[]): string {
  return JSON.stringify({ total_count: 9, check_suites: suites });
}

function run(suiteId: number, conclusion: string | null): Run {
  return {
    id: suiteId + 100,
    workflowId: 7,
    runNumber: 1,
    suiteId,
    event: "pull_request",
    createdAt: 0,
    name: "Lint",
    path: ".github/workflows/lint.yaml",
    conclusion,
    pullRequests: [],
  };
}

describe("parseSuitesPage", () => {
  // --- 正常系 -------------------------------------------------------

  it("GitHub Actions のものだけを読み、件数はほかも数える", () => {
    const other = { ...RAW, id: 22, app: { slug: "sonarqubecloud" }, conclusion: null };

    expect(parseSuitesPage(page(RAW, other))).toEqual({
      total: 9,
      size: 2,
      suites: [{ id: 21, conclusion: "success" }],
    });
  });

  it.each(["queued", "in_progress"])("%s の結論は、null にする", (status) => {
    expect(parseSuitesPage(page({ ...RAW, status })).suites).toEqual([
      { id: 21, conclusion: null },
    ]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["一覧が無い", '{"total_count":0}', "check_suites が配列"],
    ["件数が無い", '{"check_suites":[]}', "total_count が数"],
    ["app が無い", page({ ...RAW, app: null }), "app が object"],
    ["id が無い", page({ ...RAW, id: undefined }), "id が数"],
    ["終わったのに結論が無い", page({ ...RAW, conclusion: null }), "conclusion が文字列"],
  ])("%s応答は例外にする", (_name, body, message) => {
    expect(() => parseSuitesPage(body)).toThrow(message);
  });
});

describe("findMismatches", () => {
  const suites = [
    { id: 1, conclusion: "success" },
    { id: 2, conclusion: null },
  ];

  // --- 正常系 -------------------------------------------------------

  it("2 つの一覧が合っていれば、空を返す", () => {
    expect(findMismatches(suites, new Set([1, 2]), [run(1, "success"), run(2, null)])).toEqual([]);
  });

  it("結論に使わない実行の結論は比べない", () => {
    expect(findMismatches(suites, new Set([1, 2]), [])).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it("実行の一覧に無い check suite を挙げる", () => {
    expect(findMismatches(suites, new Set([1]), [])).toEqual(["一覧に無い実行（suite 2）"]);
  });

  it.each([
    ["やり直しが始まっている", run(2, "success")],
    ["結論が違う", run(1, "failure")],
    ["check suite の一覧に無い", run(3, "success")],
  ])("結論に使った実行について、%sなら挙げる", (_name, judged) => {
    expect(findMismatches(suites, new Set([1, 2, 3]), [judged])).toEqual([
      "Lint（2 つの一覧で結論が違う）",
    ]);
  });
});
