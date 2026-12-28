import { describe, expect, it } from "vitest";

import { compareText } from "./compare-text";

describe("compareText", () => {
  // ----- 正常系 -----
  it.each([
    ["a", "b", -1],
    ["b", "a", 1],
    ["a", "a", 0],
  ])("%s と %s の前後を返す", (a, b, order) => {
    expect(compareText(a, b)).toBe(order);
  });

  it("言語ごとの並びではなく、比較関数を渡さない並べ替えと同じ順にする", () => {
    const texts = ["é", "z", "Z", "a", "10", "2", "ぁ", "\u{1f600}", "\uffee", '["x","1",2]', ""];

    expect(texts.toSorted(compareText)).toEqual(texts.toSorted());
    expect(["a", "Z", "é", "z"].toSorted(compareText)).toEqual(["Z", "a", "z", "é"]);
  });
});
