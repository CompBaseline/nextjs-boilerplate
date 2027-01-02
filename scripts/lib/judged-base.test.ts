import { describe, expect, it } from "vitest";

import type { FinishedJob } from "./finished-jobs";
import { baseMark, isJudgedAgainst, judgedMerge } from "./judged-base";

const BASE = "a".repeat(40);

function scoping(succeeded: boolean, ...steps: FinishedJob["steps"]): FinishedJob {
  return { name: "static", succeeded, steps };
}

describe("baseMark", () => {
  it("base の SHA を名前に入れる", () => {
    expect(baseMark(BASE)).toBe(`Judged against ${BASE}`);
  });
});

describe("isJudgedAgainst", () => {
  const mark = { name: `Judged against ${BASE}`, succeeded: true };

  // ----- 正常系 -----
  it("その base の印を残していれば true", () => {
    expect(isJudgedAgainst([scoping(true, mark)], BASE)).toBe(true);
  });

  // ----- 異常系 -----
  it.each<[string, readonly FinishedJob[]]>([
    ["job が無い", []],
    ["印が無い", [scoping(true)]],
    ["ほかの base の印だけがある", [scoping(true, { ...mark, name: "Judged against develop" })]],
    ["印の step が成功していない", [scoping(true, { ...mark, succeeded: false })]],
    ["印が 2 つある", [scoping(true, mark, mark)]],
    ["job が落ちた", [scoping(false, mark)]],
    ["印が、違う job にある", [{ ...scoping(true, mark), name: "report" }]],
  ])("%sときは false", (_, jobs) => {
    expect(isJudgedAgainst(jobs, BASE)).toBe(false);
  });
});

describe("judgedMerge", () => {
  const merge = "b".repeat(40);
  const mark = { name: `Judged merge ${merge}`, succeeded: true };

  it("成功した一意の証跡から合成コミットの SHA を読む", () => {
    expect(judgedMerge([scoping(true, mark)])).toBe(merge);
  });

  it.each([
    ["記録が無い", [scoping(true)]],
    ["記録が不正", [scoping(true, { ...mark, name: "Judged merge not-a-sha" })]],
    ["記録が重複", [scoping(true, mark, mark)]],
    ["記録が失敗", [scoping(true, { ...mark, succeeded: false })]],
    ["job が失敗", [scoping(false, mark)]],
    ["job が重複", [scoping(true, mark), scoping(true, mark)]],
  ])("%sなら SHA を読むことができない", (_, jobs) => {
    expect(judgedMerge(jobs)).toBeUndefined();
  });
});
