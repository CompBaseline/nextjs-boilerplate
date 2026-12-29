import { describe, expect, it } from "vitest";

import { assembleRuns, parseRunsPage, type Run } from "./runs";

const RAW = {
  id: 11,
  workflow_id: 7,
  run_number: 3,
  run_attempt: 2,
  check_suite_id: 21,
  event: "pull_request",
  created_at: "2026-01-01T00:00:10Z",
  name: "Lint",
  path: ".github/workflows/lint.yaml",
  status: "completed",
  conclusion: "success",
  pull_requests: [{ number: 42 }],
};

function page(entry: Record<string, unknown>): string {
  return JSON.stringify({ total_count: 1, workflow_runs: [entry] });
}

function run(id: number): Run {
  return {
    id,
    workflowId: 7,
    runNumber: id,
    attempt: 1,
    suiteId: id + 100,
    event: "pull_request",
    createdAt: 0,
    name: "Lint",
    path: ".github/workflows/lint.yaml",
    conclusion: "success",
    pullRequests: [42],
  };
}

describe("parseRunsPage", () => {
  // --- 正常系 -------------------------------------------------------

  it("終わった実行の結論と、結び付いた PR の番号を読む", () => {
    expect(parseRunsPage(page(RAW))).toEqual({
      total: 1,
      runs: [
        {
          id: 11,
          workflowId: 7,
          runNumber: 3,
          attempt: 2,
          suiteId: 21,
          event: "pull_request",
          createdAt: Date.UTC(2026, 0, 1, 0, 0, 10),
          name: "Lint",
          path: ".github/workflows/lint.yaml",
          conclusion: "success",
          pullRequests: [42],
        },
      ],
    });
  });

  it.each(["in_progress", "queued", "waiting"])("%s の実行の結論は、null にする", (status) => {
    const { runs } = parseRunsPage(page({ ...RAW, status }));

    expect(runs[0]?.conclusion).toBeNull();
  });

  it("名前の無い実行は、定義のパスで呼ぶ", () => {
    expect(parseRunsPage(page({ ...RAW, name: null })).runs[0]?.name).toBe(RAW.path);
  });

  it("実行が 1 つも無いページを読む", () => {
    expect(parseRunsPage('{"total_count":0,"workflow_runs":[]}')).toEqual({ total: 0, runs: [] });
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["応答が null", "null", "応答 が object として読めません"],
    ["応答が文字列", '"x"', "応答 が object として読めません"],
    ["一覧が無い", '{"total_count":0}', "workflow_runs が配列として読めません"],
    ["件数が無い", '{"workflow_runs":[]}', "total_count が数として読めません"],
    ["id が無い", page({ ...RAW, id: undefined }), "id が数として読めません"],
    ["workflow の id が無い", page({ ...RAW, workflow_id: undefined }), "workflow_id が数"],
    ["実行の番号が無い", page({ ...RAW, run_number: undefined }), "run_number が数"],
    ["試行の番号が無い", page({ ...RAW, run_attempt: undefined }), "run_attempt が数"],
    ["check suite が無い", page({ ...RAW, check_suite_id: undefined }), "check_suite_id が数"],
    ["起動した出来事が無い", page({ ...RAW, event: undefined }), "event が文字列"],
    ["作られた時刻が無い", page({ ...RAW, created_at: undefined }), "created_at が文字列"],
    ["作られた時刻が読めない", page({ ...RAW, created_at: "昨日" }), "created_at が時刻"],
    ["状態が無い", page({ ...RAW, status: undefined }), "status が文字列"],
    ["path が無い", page({ ...RAW, path: undefined }), "path が文字列として読めません"],
    ["終わったのに結論が無い", page({ ...RAW, conclusion: null }), "conclusion が文字列"],
    ["PR の一覧が無い", page({ ...RAW, pull_requests: undefined }), "pull_requests が配列"],
    ["PR の番号が無い", page({ ...RAW, pull_requests: [{}] }), "number が数として読めません"],
  ])("%s応答は例外にする", (_name, body, message) => {
    expect(() => parseRunsPage(body)).toThrow(message);
  });
});

describe("assembleRuns", () => {
  // --- 正常系 -------------------------------------------------------

  it("ページをまとめ、この gate の実行を取り出す", () => {
    const pages = [
      { total: 3, runs: [run(3), run(2)] },
      { total: 3, runs: [run(1)] },
    ];

    expect(assembleRuns(pages, 1)).toEqual({
      kind: "complete",
      runs: [run(3), run(2), run(1)],
      self: run(1),
      suiteIds: new Set([103, 102, 101]),
    });
  });

  it("PR 以外で起動した実行は、check suite だけを残す", () => {
    const pushed: Run = { ...run(2), event: "push" };

    expect(assembleRuns([{ total: 2, runs: [run(1), pushed] }], 1)).toMatchObject({
      runs: [run(1)],
      suiteIds: new Set([101, 102]),
    });
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    [
      "読んだ数より件数が少ない",
      [{ total: 1, runs: [run(1), run(2)] }],
      "件数が、読んだ数と合いません",
    ],
    ["件数が読んだ数と違う", [{ total: 2, runs: [run(1)] }], "件数が、読んだ数と合いません"],
    [
      "件数がページごとに違う",
      [
        { total: 2, runs: [run(1)] },
        { total: 3, runs: [run(2)] },
      ],
      "件数が、読んだ数と合いません",
    ],
    [
      "同じ実行が 2 度ある",
      [
        { total: 2, runs: [run(1)] },
        { total: 2, runs: [run(1)] },
      ],
      "同じ実行が 2 度あります",
    ],
    ["この gate の実行が無い", [{ total: 1, runs: [run(2)] }], "この gate の実行がありません"],
  ])("%s一覧は、揃っていないと答える", (_name, pages, reason) => {
    expect(assembleRuns(pages, 1)).toEqual({
      kind: "inconsistent",
      reason: expect.stringContaining(reason),
    });
  });
});
