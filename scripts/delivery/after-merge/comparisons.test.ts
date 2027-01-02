import { describe, expect, it } from "vitest";

import type { FinishedJob } from "../../lib/finished-jobs";
import { COMPARISONS, verdictFor } from "./comparisons";

const [E2E, VRT] = COMPARISONS;
if (E2E === undefined || VRT === undefined) throw new Error("検査の一覧が足りません");

function passed(name: string, ...steps: readonly string[]): FinishedJob {
  return { name, succeeded: true, steps: steps.map((step) => ({ name: step, succeeded: true })) };
}

const SHARDS = VRT.machines.map((name) => passed(name, ...VRT.steps));
const COMPARED = [passed("e2e / e2e", ...E2E.steps), ...SHARDS, passed("vrt / vrt")];

function without(name: string): readonly FinishedJob[] {
  return COMPARED.filter((job) => job.name !== name);
}

describe("COMPARISONS", () => {
  it("E2E と story の比較を、出力の名前で並べる", () => {
    expect(COMPARISONS.map(({ name }) => name)).toEqual(["e2e", "vrt"]);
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
      const [machine = ""] = comparison.machines;
      const job = {
        ...passed(machine),
        steps: comparison.steps.map((name) => ({ name, succeeded: false })),
      };

      expect(verdictFor([...without(machine), job], comparison).answer).toBe("run");
    },
  );

  it("VRT の台が 1 つ欠け、別の台が 2 つあれば、走らせる", () => {
    const jobs = [...without("vrt / vrt-shard (4)"), passed("vrt / vrt-shard (1)", ...VRT.steps)];

    expect(verdictFor(jobs, VRT).answer).toBe("run");
  });

  it.each([
    { title: "起動していない", jobs: without("e2e / e2e") },
    {
      title: "落ちた",
      jobs: [...without("e2e / e2e"), { ...passed("e2e / e2e", ...E2E.steps), succeeded: false }],
    },
    { title: "動かす step の無い", jobs: [...without("e2e / e2e"), passed("e2e / e2e")] },
    { title: "2 つある", jobs: [...COMPARED, passed("e2e / e2e", ...E2E.steps)] },
    {
      title: "動かす step が 2 つある",
      jobs: [
        ...without("e2e / e2e"),
        {
          ...passed("e2e / e2e", ...E2E.steps),
          steps: [
            ...E2E.steps.map((name) => ({ name, succeeded: true })),
            ...E2E.steps.map((name) => ({ name, succeeded: false })),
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
    ...VRT.machines.map((name) => ({ title: `${name} が一覧に無い`, jobs: without(name) })),
    {
      title: "同じ台が 2 つある",
      jobs: [...COMPARED, passed("vrt / vrt-shard (1)", ...VRT.steps)],
    },
    {
      title: "1 台だけ比べずに通った",
      jobs: [...without("vrt / vrt-shard (3)"), passed("vrt / vrt-shard (3)")],
    },
    {
      title: "比べた台の 1 つが落ちた",
      jobs: [
        ...without("vrt / vrt-shard (3)"),
        { ...passed("vrt / vrt-shard (3)", ...VRT.steps), succeeded: false },
      ],
    },
  ])("$title VRT は、走らせる", ({ jobs }) => {
    expect(verdictFor(jobs, VRT).answer).toBe("run");
  });
});
