import { describe, expect, it, vi } from "vitest";

import { createHeldValue, MAX_SWEEP_TIMES } from "./held-value";
import { planSweep } from "./sweep";

vi.mock("./operations", () => ({
  heldOperationRule: (operation: string) =>
    operation === "plain" ? { sender: "member", hasTarget: false } : null,
}));

/** `index` 番目の人の控え。時刻も人ごとに変える。 */
function heldAt(index: number): readonly [key: string, text: string] {
  return [
    `held-submission:${String(index).padStart(22, "p")}:plain`,
    JSON.stringify(createHeldValue(index, `sealed-${index}`)),
  ];
}

describe("planSweep", () => {
  // ----- 正常系 -----
  it("読める控えは、保存した値と時刻を添えて、期限を尋ねる側に並べる", () => {
    const [key, text] = heldAt(1000);

    expect(planSweep([[key, text]])).toEqual({ broken: [], batches: [[{ key, text, at: 1000 }]] });
  });

  it("後の版の控えも、消さずに期限を尋ねる側に並べる", () => {
    const [key] = heldAt(1);
    const text = JSON.stringify({ v: 2, at: 2000 });

    expect(planSweep([[key, text]])).toEqual({ broken: [], batches: [[{ key, text, at: 2000 }]] });
  });

  it("ほかの用途の値は、壊れた形でも、どちらにも入れない", () => {
    expect(planSweep([["other", "{"]])).toEqual({ broken: [], batches: [] });
  });

  it.each([
    { count: MAX_SWEEP_TIMES, sizes: [50] },
    { count: MAX_SWEEP_TIMES + 1, sizes: [50, 1] },
    { count: MAX_SWEEP_TIMES * 2 + 1, sizes: [50, 50, 1] },
  ])("$count 件を、受け取った順のまま $sizes 件に分ける", ({ count, sizes }) => {
    const items = Array.from({ length: count }, (_, index) => heldAt(index));
    const { batches } = planSweep(items);

    expect(batches.map((batch) => batch.length)).toEqual(sizes);
    expect(batches.flat().map(({ key }) => key)).toEqual(items.map(([key]) => key));
  });

  // ----- 異常系 -----
  it("この用途のキーで読めない値は、期限を尋ねずに消す側に並べる", () => {
    const [key] = heldAt(1);

    expect(planSweep([[key, "{"]])).toEqual({ broken: [{ key, text: "{" }], batches: [] });
  });
});
