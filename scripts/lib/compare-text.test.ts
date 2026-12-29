import { describe, expect, it } from "vitest";

import { compareText } from "./compare-text";

describe("compareText", () => {
  // ----- 正常系 -----
  it.each([
    ["a", "b", -1],
    ["b", "a", 1],
    ["a", "a", 0],
    ["B", "a", -1],
  ])("%j と %j を、文字の番号の順で比べる", (a, b, expected) => {
    expect(compareText(a, b)).toBe(expected);
  });
});
