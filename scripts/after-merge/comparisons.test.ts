import { describe, expect, it } from "vitest";

import { COMPARISONS, type FinishedJob, readFinishedJobs, verdictFor } from "./comparisons";

const [E2E, VRT] = COMPARISONS;
if (E2E === undefined || VRT === undefined) throw new Error("検査の一覧が足りません");

function passed(name: string, ...passedSteps: readonly string[]): FinishedJob {
  return { name, passed: true, passedSteps };
}

const SHARDS = [1, 2, 3, 4].map((shard) => passed(`vrt / vrt-shard (${shard})`, VRT.step));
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
      { name: "Checkout", conclusion: "success" },
      { name: "Upload", conclusion: "skipped" },
      { name: "Report", conclusion: "failure" },
      { name: "Post", conclusion: null },
    ],
  };

  // ----- 正常系 -----
  it("job の結論と、成功した step だけを読む", () => {
    expect(readFinishedJobs([{ total_count: 1, jobs: [job] }])).toEqual([
      { name: "e2e / e2e", passed: true, passedSteps: ["Checkout"] },
    ]);
  });

  it.each([
    { title: "落ちた", state: { status: "completed", conclusion: "failure" } },
    { title: "取り消された", state: { status: "completed", conclusion: "cancelled" } },
    { title: "飛ばされた", state: { status: "completed", conclusion: "skipped" } },
    { title: "終わっていない", state: { status: "in_progress", conclusion: null } },
  ])("$title job は、通ったと読まない", ({ state }) => {
    const [read] = readFinishedJobs([{ total_count: 1, jobs: [{ ...job, ...state }] }]);

    expect(read?.passed).toBe(false);
  });

  // ----- 異常系 -----
  it.each([
    { title: "一覧の欠けた", page: { total_count: 2, jobs: [job] } },
    { title: "知らない結論の", page: { total_count: 1, jobs: [{ ...job, conclusion: "odd" }] } },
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
  it.each([
    { title: "起動していない", jobs: without("e2e / e2e") },
    {
      title: "落ちた",
      jobs: [...without("e2e / e2e"), { ...passed("e2e / e2e", E2E.step), passed: false }],
    },
    { title: "動かす step の無い", jobs: [...without("e2e / e2e"), passed("e2e / e2e")] },
    { title: "2 つある", jobs: [...COMPARED, passed("e2e / e2e", E2E.step)] },
  ])("$title E2E は、走らせる", ({ jobs }) => {
    expect(verdictFor(jobs, E2E).answer).toBe("run");
  });

  it.each([
    { title: "結論を出す job が無い", jobs: without("vrt / vrt") },
    {
      title: "結論を出す job が落ちた",
      jobs: [...without("vrt / vrt"), { ...passed("vrt / vrt"), passed: false }],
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
    {
      title: "1 台だけ比べずに通った",
      jobs: [...without("vrt / vrt-shard (3)"), passed("vrt / vrt-shard (3)")],
    },
    {
      title: "比べた台の 1 つが落ちた",
      jobs: [
        ...without("vrt / vrt-shard (3)"),
        { ...passed("vrt / vrt-shard (3)", VRT.step), passed: false },
      ],
    },
  ])("$title VRT は、走らせる", ({ jobs }) => {
    expect(verdictFor(jobs, VRT).answer).toBe("run");
  });
});
