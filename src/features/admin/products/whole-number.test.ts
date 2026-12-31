import { describe, expect, it } from "vitest";

import { toWholeNumber } from "./whole-number";

describe("toWholeNumber", () => {
  it.each([
    { spelling: "0", expected: 0 },
    { spelling: "50", expected: 50 },
    { spelling: "007", expected: 7 },
    { spelling: " 12 ", expected: 12 },
    { spelling: String(Number.MAX_SAFE_INTEGER), expected: Number.MAX_SAFE_INTEGER },
  ])("「$spelling」を $expected と読む", ({ spelling, expected }) => {
    expect(toWholeNumber(spelling)).toBe(expected);
  });

  it.each([
    "",
    " ",
    "1e3",
    "0x10",
    "0b11",
    "+5",
    "-1",
    "1.5",
    "1.0",
    "1 000",
    "いくつか",
    String(Number.MAX_SAFE_INTEGER + 2),
  ])("「%s」は読まない", (spelling) => {
    expect(toWholeNumber(spelling)).toBeNull();
  });
});
