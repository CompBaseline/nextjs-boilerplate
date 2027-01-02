import { describe, expect, it } from "vitest";

import { type FinishedJob, type Machines, ranThrough, readFinishedJobs } from "./finished-jobs";

const CHECK: Machines = {
  verdict: "test / test",
  machines: ["test / test-shard (1)", "test / test-shard (2)"],
  steps: ["Prepare", "Run"],
};

function passed(name: string, ...steps: readonly string[]): FinishedJob {
  return { name, succeeded: true, steps: steps.map((step) => ({ name: step, succeeded: true })) };
}

const RAN = [passed(CHECK.verdict), ...CHECK.machines.map((name) => passed(name, ...CHECK.steps))];

function without(name: string): readonly FinishedJob[] {
  return RAN.filter((job) => job.name !== name);
}

describe("readFinishedJobs", () => {
  const job = {
    id: 1,
    name: "e2e / e2e",
    status: "completed",
    conclusion: "success",
    steps: [
      { name: "Checkout", status: "completed", conclusion: "success" },
      { name: "Upload", status: "completed", conclusion: "skipped" },
      { name: "Report", status: "completed", conclusion: "failure" },
      { name: "Post", status: "queued", conclusion: null },
    ],
  };

  // ----- 正常系 -----
  it("job と step の名前と、成功したかを読む", () => {
    expect(readFinishedJobs([{ total_count: 1, jobs: [job] }])).toEqual([
      {
        name: "e2e / e2e",
        succeeded: true,
        steps: [
          { name: "Checkout", succeeded: true },
          { name: "Upload", succeeded: false },
          { name: "Report", succeeded: false },
          { name: "Post", succeeded: false },
        ],
      },
    ]);
  });

  it.each([
    { title: "落ちた", state: { conclusion: "failure" } },
    { title: "取り消された", state: { conclusion: "cancelled" } },
    { title: "飛ばされた", state: { conclusion: "skipped" } },
    { title: "neutral で終わった", state: { conclusion: "neutral" } },
    { title: "知らない結論の", state: { conclusion: "odd" } },
    { title: "終わっていない", state: { status: "in_progress" } },
  ])("$title job は、成功に数えない", ({ state }) => {
    const [read] = readFinishedJobs([{ total_count: 1, jobs: [{ ...job, ...state }] }]);

    expect(read?.succeeded).toBe(false);
  });

  // ----- 異常系 -----
  it.each([
    { title: "一覧の欠けた", page: { total_count: 2, jobs: [job] } },
    { title: "名前の無い", page: { total_count: 1, jobs: [{ ...job, name: undefined }] } },
    { title: "step の無い", page: { total_count: 1, jobs: [{ ...job, steps: undefined }] } },
  ])("$title答えは読まない", ({ page }) => {
    expect(() => readFinishedJobs([page])).toThrow("GitHub の答えを読めません");
  });
});

describe("ranThrough", () => {
  // ----- 正常系 -----
  it("結論を出す job と、全部の台の step が成功していれば true", () => {
    expect(ranThrough(RAN, CHECK)).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    { title: "結論を出す job が無い", jobs: without(CHECK.verdict) },
    {
      title: "結論を出す job が落ちた",
      jobs: [...without(CHECK.verdict), { ...passed(CHECK.verdict), succeeded: false }],
    },
    { title: "台が 1 つ欠けた", jobs: without("test / test-shard (2)") },
    {
      title: "台の 1 つが、検査せずに通った",
      jobs: [...without("test / test-shard (2)"), passed("test / test-shard (2)")],
    },
    {
      title: "検査した台の 1 つが落ちた",
      jobs: [
        ...without("test / test-shard (2)"),
        { ...passed("test / test-shard (2)", ...CHECK.steps), succeeded: false },
      ],
    },
    ...CHECK.steps.map((step) => ({
      title: `台の 1 つが、「${step}」だけを動かして通った`,
      jobs: [...without("test / test-shard (2)"), passed("test / test-shard (2)", step)],
    })),
    { title: "同じ名前の job が 2 つある", jobs: [...RAN, passed(CHECK.verdict)] },
  ])("$titleときは false", ({ jobs }) => {
    expect(ranThrough(jobs, CHECK)).toBe(false);
  });
});
