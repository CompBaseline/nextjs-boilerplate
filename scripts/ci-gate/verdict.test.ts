import { describe, expect, it } from "vitest";

import type { Run } from "./runs";
import { findFailedNeeds, findInheritedNeeds, isSuperseded, judgeRuns } from "./verdict";

const PULL_REQUEST = 42;

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 1,
    workflowId: 7,
    runNumber: 1,
    attempt: 1,
    suiteId: 1,
    event: "pull_request",
    createdAt: 0,
    name: "Lint",
    path: ".github/workflows/lint.yaml",
    conclusion: "success",
    pullRequests: [PULL_REQUEST],
    ...overrides,
  };
}

const SELF = run({
  id: 100,
  workflowId: 9,
  runNumber: 5,
  name: "CI",
  path: ".github/workflows/ci.yaml",
  conclusion: null,
});

describe("findFailedNeeds", () => {
  // --- 正常系 -------------------------------------------------------

  it("全部の job が通っていれば、何も挙げない", () => {
    expect(findFailedNeeds('{"static":{"result":"success"}}')).toEqual([]);
  });

  it("差分が届かないと static が答えた job は、起動していなくても挙げない", () => {
    const needs = {
      static: { result: "success", outputs: { vrt: "false", e2e: "true" } },
      vrt: { result: "skipped", outputs: {} },
      e2e: { result: "success", outputs: {} },
    };

    expect(findFailedNeeds(JSON.stringify(needs))).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each(["failure", "cancelled", "skipped"])("%s の job を挙げる", (outcome) => {
    const needs = { build: { result: "success" }, static: { result: outcome } };

    expect(findFailedNeeds(JSON.stringify(needs))).toEqual([`static（${outcome}）`]);
  });

  it.each([
    ["届くと答えた", { result: "success", outputs: { vrt: "true" } }, ["vrt（skipped）"]],
    ["空の答えを返した", { result: "success", outputs: { vrt: "" } }, ["vrt（skipped）"]],
    [
      "ほかの job にだけ答えた",
      { result: "success", outputs: { e2e: "false" } },
      ["vrt（skipped）"],
    ],
    ["何も答えていない", { result: "success" }, ["vrt（skipped）"]],
    [
      "届かないと答えた後に落ちた",
      { result: "failure", outputs: { vrt: "false" } },
      ["static（failure）", "vrt（skipped）"],
    ],
    [
      "届かないと答えた後に取り消された",
      { result: "cancelled", outputs: { vrt: "false" } },
      ["static（cancelled）", "vrt（skipped）"],
    ],
  ])("static が%sとき、起動しなかった job を挙げる", (_name, deciding, expected) => {
    const needs = { static: deciding, vrt: { result: "skipped" } };

    expect(findFailedNeeds(JSON.stringify(needs))).toEqual(expected);
  });

  it("static の答えが無ければ、起動しなかった job を挙げる", () => {
    const needs = {
      lint: { result: "success", outputs: { vrt: "false" } },
      vrt: { result: "skipped" },
    };

    expect(findFailedNeeds(JSON.stringify(needs))).toEqual(["vrt（skipped）"]);
  });

  it.each(["failure", "cancelled"])(
    "差分が届かないと答えがあっても、起動して %s になった job は挙げる",
    (outcome) => {
      const needs = {
        static: { result: "success", outputs: { vrt: "false" } },
        vrt: { result: outcome },
      };

      expect(findFailedNeeds(JSON.stringify(needs))).toEqual([`vrt（${outcome}）`]);
    },
  );

  it("通っていない job が 2 つあれば、両方を挙げる", () => {
    const needs = { static: { result: "failure" }, build: { result: "cancelled" } };

    expect(findFailedNeeds(JSON.stringify(needs))).toEqual([
      "static（failure）",
      "build（cancelled）",
    ]);
  });

  it.each(['{"static":{}}', '{"static":null}'])("結果の無い job %s を挙げる", (needs) => {
    expect(findFailedNeeds(needs)).toEqual(["static（undefined）"]);
  });

  it.each([
    ["1 つも載っていない needs", "{}", "job が 1 つもありません"],
    ["null の needs", "null", "object として読めません"],
    ["配列の needs", "[]", "object として読めません"],
    ["文字列の needs", '"static"', "object として読めません"],
  ])("%sは例外にする", (_name, needs, message) => {
    expect(() => findFailedNeeds(needs)).toThrow(message);
  });
});

describe("findInheritedNeeds", () => {
  const needs = (over: Readonly<Record<string, unknown>> = {}): string =>
    JSON.stringify({
      static: { result: "success", outputs: {} },
      inherit: { result: "success", outputs: { test: "inherit", dast: "run" } },
      test: { result: "skipped" },
      ...over,
    });

  // --- 正常系 -------------------------------------------------------

  it("引き継ぐと答えがあって起動しなかった job を挙げ、落ちた側には入れない", () => {
    expect(findInheritedNeeds(needs())).toEqual(["test"]);
    expect(findFailedNeeds(needs())).toEqual([]);
  });

  it.each(["skipped", "failure"])("inherit が %s でも検査が通っていれば落とさない", (result) => {
    const source = needs({ inherit: { result }, test: { result: "success" } });

    expect(findInheritedNeeds(source)).toEqual([]);
    expect(findFailedNeeds(source)).toEqual([]);
  });

  it("差分が届かない job は、引き継いだと数えない", () => {
    const source = needs({ static: { result: "success", outputs: { test: "false" } } });

    expect(findInheritedNeeds(source)).toEqual([]);
    expect(findFailedNeeds(source)).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    [
      "走らせると答えた",
      { dast: { result: "skipped" }, test: { result: "success" } },
      "dast（skipped）",
    ],
    ["inherit が起動しなかったのに、降りた", { inherit: { result: "skipped" } }, "test（skipped）"],
    ["起動して落ちた", { test: { result: "failure" } }, "test（failure）"],
    [
      "答えた後に答える job が落ちた",
      { inherit: { result: "failure", outputs: { test: "inherit" } } },
      "test（skipped）",
    ],
  ])("%s job は、落ちた側に挙げる", (_name, over, failed) => {
    expect(findInheritedNeeds(needs(over))).toEqual([]);
    expect(findFailedNeeds(needs(over))).toContain(failed);
  });
});

describe("judgeRuns", () => {
  // --- 正常系 -------------------------------------------------------

  it.each(["success", "skipped", "neutral"])("%s の実行は赤と数えない", (conclusion) => {
    const passed = run({ conclusion });

    expect(judgeRuns([SELF, passed], SELF, PULL_REQUEST)).toEqual({
      failed: [],
      pending: [],
      judged: [passed],
    });
  });

  it.each([
    ["この PR の", [PULL_REQUEST]],
    ["PR に結び付いていない", []],
  ])("まだ終わっていない%s実行を、赤と分けて挙げる", (_name, pullRequests) => {
    const running = run({ conclusion: null, pullRequests });

    expect(judgeRuns([SELF, running], SELF, PULL_REQUEST)).toEqual({
      failed: [],
      pending: [running],
      judged: [running],
    });
  });

  it.each([
    ["この gate の workflow", { workflowId: SELF.workflowId }],
    ["画像の承認", { path: ".github/workflows/baseline-approval.yaml" }],
    ["ラベルの計測を待つ検査", { path: ".github/workflows/label-gate.yaml" }],
    ["ref の付いた画像の承認", { path: ".github/workflows/baseline-approval.yaml@refs/pull/1" }],
    ["別の PR", { pullRequests: [99] }],
  ])("%sの実行は、失敗していても数えない", (_name, overrides) => {
    const other = run({ conclusion: "failure", ...overrides });

    expect(judgeRuns([SELF, other], SELF, PULL_REQUEST)).toEqual({
      failed: [],
      pending: [],
      judged: [],
    });
  });

  it.each([
    ["通った", "success"],
    ["失敗した", "failure"],
    ["実行中の", null],
  ])("後ろに%s実行がある取り消しは、赤と数えない", (_name, conclusion) => {
    const cancelled = run({ conclusion: "cancelled" });
    const newer = run({ id: 2, runNumber: 2, conclusion });

    expect(judgeRuns([SELF, newer, cancelled], SELF, PULL_REQUEST)).toMatchObject({
      failed: conclusion === "failure" ? [newer] : [],
      pending: conclusion === null ? [newer] : [],
    });
  });

  it("再実行を取り消したら、後ろに通った実行があっても赤と数える", () => {
    const retried = run({ conclusion: "cancelled", attempt: 2 });
    const newer = run({ id: 2, runNumber: 2 });

    expect(judgeRuns([SELF, newer, retried], SELF, PULL_REQUEST).failed).toEqual([retried]);
  });

  it.each([
    ["通った", "success", { failed: 0, pending: 0 }],
    ["実行中の", null, { failed: 0, pending: 1 }],
    ["失敗した", "failure", { failed: 1, pending: 0 }],
  ])(
    "この gate の workflow の、PR の分からない%s後の実行を、ほかの workflow と同じに数える",
    (_name, conclusion, expected) => {
      const newer = { ...SELF, id: 101, runNumber: 6, pullRequests: [], conclusion };
      const verdict = judgeRuns([SELF, newer], SELF, PULL_REQUEST);

      expect({ failed: verdict.failed.length, pending: verdict.pending.length }).toEqual(expected);
      expect(verdict.judged).toEqual([newer]);
    },
  );

  it.each([
    ["PR の分からない前の実行", { runNumber: 4, pullRequests: [] }],
    ["別の PR の後の実行", { runNumber: 6, pullRequests: [99] }],
  ])("この gate の workflow の%sは、失敗していても数えない", (_name, overrides) => {
    const other = { ...SELF, id: 101, conclusion: "failure", ...overrides };

    expect(judgeRuns([SELF, other], SELF, PULL_REQUEST).judged).toEqual([]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each(["failure", "timed_out", "action_required", "startup_failure", "stale", "未知の結論"])(
    "%s の実行を赤と数える",
    (conclusion) => {
      const red = run({ conclusion });

      expect(judgeRuns([SELF, red], SELF, PULL_REQUEST).failed).toEqual([red]);
    },
  );

  it.each([
    ["PR に結び付いていない", { pullRequests: [] }],
    ["ほかの PR にも結び付いた", { pullRequests: [99, PULL_REQUEST] }],
    ["画像の承認に似た名前の", { path: ".github/workflows/baseline-approval-retake.yaml" }],
  ])("%s実行の失敗を、赤と数える", (_name, overrides) => {
    const red = run({ conclusion: "failure", ...overrides });

    expect(judgeRuns([SELF, red], SELF, PULL_REQUEST).failed).toEqual([red]);
  });

  it("失敗した実行は、同じ workflow の後の実行が通っていても赤と数える", () => {
    const red = run({ conclusion: "failure" });
    const newer = run({ id: 2, runNumber: 2 });

    expect(judgeRuns([SELF, newer, red], SELF, PULL_REQUEST).failed).toEqual([red]);
  });

  it.each([
    ["後の実行が無い", []],
    ["前の実行だけがある", [run({ id: 2, runNumber: 0 })]],
    ["別の workflow の実行だけがある", [run({ id: 2, runNumber: 2, workflowId: 8 })]],
    ["別の PR の実行だけがある", [run({ id: 2, runNumber: 2, pullRequests: [99] })]],
    ["PR に結び付いていない後の実行だけがある", [run({ id: 2, runNumber: 2, pullRequests: [] })]],
  ])("%s取り消しを、赤と数える", (_name, others) => {
    const cancelled = run({ conclusion: "cancelled" });

    expect(judgeRuns([SELF, cancelled, ...others], SELF, PULL_REQUEST).failed).toEqual([cancelled]);
  });

  it("PR に結び付いていない取り消しは、後の実行があっても赤と数える", () => {
    const cancelled = run({ conclusion: "cancelled", pullRequests: [] });
    const newer = run({ id: 2, runNumber: 2 });

    expect(judgeRuns([SELF, newer, cancelled], SELF, PULL_REQUEST).failed).toEqual([cancelled]);
  });

  it("後の実行も取り消されていれば、両方を赤と数える", () => {
    const first = run({ conclusion: "cancelled" });
    const second = run({ id: 2, runNumber: 2, conclusion: "cancelled" });

    expect(judgeRuns([SELF, first, second], SELF, PULL_REQUEST).failed).toEqual([first, second]);
  });
});

describe("isSuperseded", () => {
  const newer = { ...SELF, id: 101, runNumber: 6 };

  it.each([
    ["同じ PR だけ", [PULL_REQUEST]],
    ["ほかの PR と同じ PR", [99, PULL_REQUEST]],
  ])("%sに結び付いた新しい実行があれば true", (_name, pullRequests) => {
    expect(isSuperseded([SELF, { ...newer, pullRequests }], SELF, PULL_REQUEST)).toBe(true);
  });

  it.each([
    ["自分だけ", SELF],
    ["前の実行だけ", { ...SELF, id: 99, runNumber: 4 }],
    ["別の workflow の実行だけ", { ...newer, workflowId: 8 }],
    ["別の PR の実行だけ", { ...newer, pullRequests: [99] }],
    ["PR に結び付いていない実行だけ", { ...newer, pullRequests: [] }],
  ])("%sなら false", (_name, other) => {
    expect(isSuperseded([other], SELF, PULL_REQUEST)).toBe(false);
  });
});
