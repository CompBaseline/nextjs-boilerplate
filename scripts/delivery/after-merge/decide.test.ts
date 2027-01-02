import { describe, expect, it, vi } from "vitest";

import { CI_WORKFLOW } from "../../lib/actions-runs";
import type { FinishedJob } from "../../lib/finished-jobs";
import { COMPARISONS } from "./comparisons";
import { decide, type Source } from "./decide";
import type { Merge } from "./merge";
import type { CiRun } from "./runs";

const MERGED = "a".repeat(40);
const BASE = "b".repeat(40);
const HEAD = "c".repeat(40);
const OTHER = "d".repeat(40);
const TREE = "e".repeat(40);
const PUSH = { sha: MERGED, branch: "release/v1.0.0" };

const MERGE: Merge = {
  sha: MERGED,
  tree: TREE,
  parents: [
    { sha: BASE, tree: "f".repeat(40) },
    { sha: HEAD, tree: TREE },
  ],
  pulls: [
    {
      number: 7,
      merged: true,
      mergeCommit: MERGED,
      head: HEAD,
      headBranch: "feature/a",
      base: PUSH.branch,
      fork: false,
      retargeted: 0,
    },
  ],
};
const COMPARED: readonly FinishedJob[] = [
  ...COMPARISONS.flatMap(({ machines, steps }) =>
    machines.map((name) => ({
      name,
      succeeded: true,
      steps: steps.map((step) => ({ name: step, succeeded: true })),
    })),
  ),
  { name: "vrt / vrt", succeeded: true, steps: [] },
];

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

function source(overrides: Partial<Source> = {}): Source {
  return {
    merge: async () => MERGE,
    headPulls: async () => [7],
    behind: async () => 0,
    runs: async () => [ciRun()],
    jobs: async () => COMPARED,
    ...overrides,
  };
}

async function answers(overrides: Partial<Source> = {}): Promise<Record<string, string>> {
  const decision = await decide(source(overrides), PUSH);

  return Object.fromEntries(Object.entries(decision).map(([name, { answer }]) => [name, answer]));
}

const BOTH_RUN = { e2e: "run", vrt: "run" };

describe("decide", () => {
  // ----- 省くとき -----
  it("同じ木を PR が比べて通していれば、どちらも省く", async () => {
    expect(await answers()).toEqual({ e2e: "skip", vrt: "skip" });
  });

  it("検査ごとに答える", async () => {
    const jobs = async () => COMPARED.filter(({ name }) => !name.startsWith("vrt"));

    expect(await answers({ jobs })).toEqual({ e2e: "skip", vrt: "run" });
  });

  it("merge 前の先頭と、PR の head を比べる", async () => {
    const behind = vi.fn(async () => 0);

    await decide(source({ behind }), PUSH);

    expect(behind).toHaveBeenCalledWith(BASE, HEAD);
  });

  it("run を選び、その job を読み、run をもう一度読む", async () => {
    const order: string[] = [];
    const runs = async () => {
      order.push("runs");
      return [ciRun({ id: 5 })];
    };
    const jobs = async (runId: number) => {
      order.push(`jobs ${runId}`);
      return COMPARED;
    };

    expect(await answers({ runs, jobs })).toEqual({ e2e: "skip", vrt: "skip" });
    expect(order).toEqual(["runs", "jobs 5", "runs"]);
  });

  // ----- 走らせるとき -----
  it.each<{ title: string; overrides: Partial<Source> }>([
    {
      title: "木が違う",
      overrides: { merge: async () => ({ ...MERGE, tree: "0".repeat(40) }) },
    },
    { title: "PR が見つからない", overrides: { merge: async () => ({ ...MERGE, pulls: [] }) } },
    { title: "PR の head が遅れている", overrides: { behind: async () => 1 } },
    {
      title: "同じ head の PR がほかにもある",
      overrides: { headPulls: async () => [7, 8] },
    },
    { title: "その head の PR が見つからない", overrides: { headPulls: async () => [] } },
    {
      title: "その head の PR が、merge した PR と違う",
      overrides: { headPulls: async () => [8] },
    },
    { title: "CI の run が無い", overrides: { runs: async () => [] } },
    {
      title: "ほかの head の run しか無い",
      overrides: { runs: async () => [ciRun({ head: OTHER })] },
    },
    { title: "検査が降りていた", overrides: { jobs: async () => [] } },
  ])("$titleときは、どちらも走らせる", async ({ overrides }) => {
    expect(await answers(overrides)).toEqual(BOTH_RUN);
  });

  it("いちばん新しい CI が通っていなければ、前に通った CI があってもどちらも走らせる", async () => {
    const runs = async () => [
      ciRun({ id: 1 }),
      ciRun({ id: 2, createdAt: "2026-01-02T00:00:00Z", succeeded: false }),
    ];

    expect(await answers({ runs })).toEqual(BOTH_RUN);
  });

  it.each([[[8]], [[7, 8]]])(
    "初めに読んだ CI に PR の番号 %j が残っていれば、job を読まずに走らせる",
    async (pullRequests) => {
      const jobs = vi.fn(async () => COMPARED);
      const runs = vi
        .fn<Source["runs"]>()
        .mockResolvedValueOnce([ciRun({ pullRequests })])
        .mockResolvedValue([ciRun()]);

      expect(await answers({ jobs, runs })).toEqual(BOTH_RUN);
      expect(jobs).not.toHaveBeenCalled();
    },
  );

  it.each<{ title: string; after: readonly CiRun[] }>([
    {
      title: "新しい CI が始まった",
      after: [ciRun(), ciRun({ id: 2, createdAt: "2026-01-02T00:00:00Z" })],
    },
    { title: "CI がやり直された", after: [ciRun({ attempt: 2 })] },
    { title: "CI の結論が変わった", after: [ciRun({ succeeded: false })] },
    { title: "CI が別の PR のものになった", after: [ciRun({ pullRequests: [8] })] },
    { title: "CI の実行が消えた", after: [] },
  ])("job を読んでいる間に$titleときは、どちらも走らせる", async ({ after }) => {
    const runs = vi
      .fn<Source["runs"]>()
      .mockResolvedValueOnce([ciRun()])
      .mockResolvedValueOnce(after);

    expect(await answers({ runs })).toEqual(BOTH_RUN);
  });

  it.each(["merge", "headPulls", "behind", "runs", "jobs"] as const)(
    "%s の答えを読めないときは、理由を添えてどちらも走らせる",
    async (name) => {
      const unread = { [name]: () => Promise.reject(new Error("読めません")) };

      expect(await decide(source(unread), PUSH)).toEqual({
        e2e: { answer: "run", reason: "読めません" },
        vrt: { answer: "run", reason: "読めません" },
      });
    },
  );

  it("同じ head の PR がほかにもあれば、run を読まずに答える", async () => {
    const runs = vi.fn(async () => [ciRun()]);

    await decide(source({ runs, headPulls: async () => [7, 8] }), PUSH);

    expect(runs).not.toHaveBeenCalled();
  });
});
