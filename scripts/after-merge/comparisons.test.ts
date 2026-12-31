import { describe, expect, it } from "vitest";

import { COMPARISONS, type FinishedJob, readFinishedJobs, verdictFor } from "./comparisons";

const [E2E, VRT] = COMPARISONS;
if (E2E === undefined || VRT === undefined) throw new Error("検査の一覧が足りません");

function passed(name: string, ...steps: readonly string[]): FinishedJob {
  return { name, succeeded: true, steps: steps.map((step) => ({ name: step, succeeded: true })) };
}

const SHARDS = VRT.comparing.map((name) => passed(name, VRT.step));
const COMPARED = [passed("e2e / e2e", E2E.step), ...SHARDS, passed("vrt / vrt")];

function without(name: string): readonly FinishedJob[] {
  return COMPARED.filter((job) => job.name !== name);
}

describe("COMPARISONS", () => {
  it("E2E と story の比較を、出力の名前で並べる", () => {
    expect(COMPARISONS.map(({ name }) => name)).toEqual(["e2e", "vrt"]);
  });
});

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

describe("verdictFor", () => {
  // ----- 省くとき -----
  it.each(COMPARISONS)("$name は、全部の台が比べて通っていれば省く", (comparison) => {
    expect(verdictFor(COMPARED, comparison).answer).toBe("skip");
  });

  // ----- 走らせるとき -----
  it.each(COMPARISONS)(
    "$name は、job が成功しても、比べる step が成功していなければ走らせる",
    (comparison) => {
      const [machine = ""] = comparison.comparing;
      const job = { ...passed(machine), steps: [{ name: comparison.step, succeeded: false }] };

      expect(verdictFor([...without(machine), job], comparison).answer).toBe("run");
    },
  );

  it("VRT の台が 1 つ欠け、別の台が 2 つあれば、走らせる", () => {
    const jobs = [...without("vrt / vrt-shard (4)"), passed("vrt / vrt-shard (1)", VRT.step)];

    expect(verdictFor(jobs, VRT).answer).toBe("run");
  });

  it.each([
    { title: "起動していない", jobs: without("e2e / e2e") },
    {
      title: "落ちた",
      jobs: [...without("e2e / e2e"), { ...passed("e2e / e2e", E2E.step), succeeded: false }],
    },
    { title: "動かす step の無い", jobs: [...without("e2e / e2e"), passed("e2e / e2e")] },
    { title: "2 つある", jobs: [...COMPARED, passed("e2e / e2e", E2E.step)] },
    {
      title: "動かす step が 2 つある",
      jobs: [
        ...without("e2e / e2e"),
        {
          ...passed("e2e / e2e", E2E.step),
          steps: [
            { name: E2E.step, succeeded: true },
            { name: E2E.step, succeeded: false },
          ],
        },
      ],
    },
  ])("$title E2E は、走らせる", ({ jobs }) => {
    expect(verdictFor(jobs, E2E).answer).toBe("run");
  });

  it.each([
    { title: "結論を出す job が無い", jobs: without("vrt / vrt") },
    {
      title: "結論を出す job が落ちた",
      jobs: [...without("vrt / vrt"), { ...passed("vrt / vrt"), succeeded: false }],
    },
    { title: "比べる台が 1 つも無い", jobs: [passed("vrt / vrt")] },
    {
      title: "どの台も比べずに通った",
      jobs: [
        passed("vrt / vrt"),
        ...SHARDS.map(({ name }) =>
          passed(name, "Build Storybook and compare this shard's stories"),
        ),
      ],
    },
    ...VRT.comparing.map((name) => ({ title: `${name} が一覧に無い`, jobs: without(name) })),
    {
      title: "同じ台が 2 つある",
      jobs: [...COMPARED, passed("vrt / vrt-shard (1)", VRT.step)],
    },
    {
      title: "1 台だけ比べずに通った",
      jobs: [...without("vrt / vrt-shard (3)"), passed("vrt / vrt-shard (3)")],
    },
    {
      title: "比べた台の 1 つが落ちた",
      jobs: [
        ...without("vrt / vrt-shard (3)"),
        { ...passed("vrt / vrt-shard (3)", VRT.step), succeeded: false },
      ],
    },
  ])("$title VRT は、走らせる", ({ jobs }) => {
    expect(verdictFor(jobs, VRT).answer).toBe("run");
  });
});
