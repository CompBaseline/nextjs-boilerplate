import { describe, expect, it } from "vitest";

import { isHeldKey, toHeldKey } from "./held-key";

const PERSON = "p".repeat(22);
const TARGET = "t".repeat(22);

describe("toHeldKey", () => {
  // ----- 正常系 -----
  it("人、操作、対象のどれかが違えば、別のキーにする", () => {
    const keys = [
      { person: PERSON, operation: "targeted", target: TARGET },
      { person: "q".repeat(22), operation: "targeted", target: TARGET },
      { person: PERSON, operation: "plain", target: TARGET },
      { person: PERSON, operation: "targeted", target: "u".repeat(22) },
      { person: PERSON, operation: "targeted", target: null },
    ].map(toHeldKey);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("isHeldKey", () => {
  // ----- 正常系 -----
  it("この用途のキーを見分ける", () => {
    expect(isHeldKey(toHeldKey({ person: PERSON, operation: "plain", target: null }))).toBe(true);
  });

  // ----- 異常系 -----
  it.each(["held-submission", "held-submissions:a", "other:held-submission:"])(
    "ほかの用途のキー %s は含めない",
    (key) => {
      expect(isHeldKey(key)).toBe(false);
    },
  );
});
