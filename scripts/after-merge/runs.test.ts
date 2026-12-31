import { describe, expect, it } from "vitest";

import { CI_WORKFLOW, type CiRun, readCiRuns, trustedRun } from "./runs";

const HEAD = "c".repeat(40);
const ORIGIN = { base: "b".repeat(40), head: HEAD, headBranch: "feature/a", pull: 7 };
const LATER = "2026-01-02T00:00:00Z";

function ciRun(overrides: Partial<CiRun> = {}): CiRun {
  return {
    id: 1,
    head: HEAD,
    workflow: CI_WORKFLOW,
    state: "passed",
    attempt: 1,
    createdAt: "2026-01-01T00:00:00Z",
    pullRequests: [],
    succeeded: true,
    ...overrides,
  };
}

describe("CI_WORKFLOW", () => {
  it("PR の検査を呼ぶ workflow を指す", () => {
    expect(CI_WORKFLOW).toBe(".github/workflows/ci.yaml");
  });
});

describe("readCiRuns", () => {
  const run = {
    id: 1,
    head_sha: HEAD,
    head_branch: "feature/a",
    path: CI_WORKFLOW,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
    created_at: "2026-01-01T00:00:00Z",
    pull_requests: [],
  };

  // ----- 正常系 -----
  it("成功して終わった run を読む", () => {
    expect(readCiRuns([{ total_count: 1, workflow_runs: [run] }], "feature/a")).toEqual([ciRun()]);
  });

  it.each([
    { title: "落ちた", state: { conclusion: "failure" } },
    { title: "飛ばされた", state: { conclusion: "skipped" } },
    { title: "取り消された", state: { conclusion: "cancelled" } },
    { title: "neutral で終わった", state: { conclusion: "neutral" } },
    { title: "終わっていない", state: { status: "in_progress", conclusion: null } },
  ])("$title run は、成功に数えない", ({ state }) => {
    const pages = [{ total_count: 1, workflow_runs: [{ ...run, ...state }] }];

    expect(readCiRuns(pages, "feature/a").map(({ succeeded }) => succeeded)).toEqual([false]);
  });

  it("成功したかを、run ごとに読む", () => {
    const runs = [
      run,
      { ...run, id: 2, created_at: LATER, conclusion: "neutral" },
      { ...run, id: 3, conclusion: "failure" },
    ];
    const read = readCiRuns([{ total_count: 3, workflow_runs: runs }], "feature/a");

    expect(read.map(({ id, succeeded }) => [id, succeeded])).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    expect(trustedRun(read, ORIGIN)).toBeUndefined();
  });

  // ----- 異常系 -----
  it("ほかのブランチの run があれば読まない", () => {
    expect(() => readCiRuns([{ total_count: 1, workflow_runs: [run] }], "feature/b")).toThrow(
      "頼んでいない run です",
    );
  });
});

describe("trustedRun", () => {
  // ----- 選べるとき -----
  it("いちばん新しい CI を、並びに関わらず選ぶ", () => {
    const newest = ciRun({ id: 2, createdAt: LATER });

    expect(trustedRun([ciRun(), newest], ORIGIN)).toEqual(newest);
    expect(trustedRun([newest, ciRun()], ORIGIN)).toEqual(newest);
  });

  it("ほかの workflow とほかの head の run は、新しくても見ない", () => {
    const others = [
      ciRun({ id: 3, createdAt: LATER, workflow: ".github/workflows/lint.yaml" }),
      ciRun({ id: 4, createdAt: LATER, head: "d".repeat(40) }),
    ];

    expect(trustedRun([ciRun(), ...others], ORIGIN)).toEqual(ciRun());
  });

  it("merge した PR の番号だけが残る run は選ぶ", () => {
    expect(trustedRun([ciRun({ pullRequests: [7] })], ORIGIN)?.id).toBe(1);
  });

  // ----- 選べないとき -----
  it.each<{ title: string; runs: readonly CiRun[] }>([
    { title: "run が無い", runs: [] },
    {
      title: "いちばん新しい run が成功していない",
      runs: [ciRun(), ciRun({ id: 2, createdAt: LATER, succeeded: false })],
    },
    {
      title: "いちばん新しい run に、別の PR の番号が残っている",
      runs: [ciRun(), ciRun({ id: 2, createdAt: LATER, pullRequests: [8] })],
    },
    {
      title: "merge した PR と別の PR の、両方の番号が残っている",
      runs: [ciRun({ pullRequests: [7, 8] })],
    },
    { title: "同じ時刻の run が 2 つある", runs: [ciRun(), ciRun({ id: 2 })] },
  ])("$titleなら、選ばない", ({ runs }) => {
    expect(trustedRun(runs, ORIGIN)).toBeUndefined();
  });
});
