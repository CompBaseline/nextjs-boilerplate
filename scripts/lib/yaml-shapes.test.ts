import { describe, expect, it } from "vitest";

import {
  HARMLESS,
  isLeaf,
  isNames,
  keysOf,
  namesOf,
  referenceIn,
  refusedWith,
  shapeUnder,
} from "./yaml-shapes";

const ENTRY = { name: "a", plain: "x", value: "x" };
const LEAF = referenceIn("n");

describe("HARMLESS", () => {
  // ----- 正常系 -----
  it("参照ではないことを表す", () => {
    expect(HARMLESS).toEqual({ kind: "harmless" });
  });
});

describe("keysOf", () => {
  // ----- 正常系 -----
  it("項目ごとの形を引けるようにする", () => {
    const child = keysOf({});
    const mapping = () => HARMLESS;

    expect(keysOf({ a: child, b: null }, LEAF, mapping)).toEqual({
      kind: "keys",
      keys: new Map([
        ["a", child],
        ["b", null],
      ]),
      mapping,
      scalar: LEAF,
    });
  });
});

describe("namesOf", () => {
  // ----- 正常系 -----
  it("どの名前にも同じ形を当てる", () => {
    const each = keysOf({});

    expect(namesOf(each, LEAF)).toEqual({ each, kind: "names", scalar: LEAF });
  });
});

describe("referenceIn", () => {
  // ----- 正常系 -----
  it("何が書かれていても、その書き方の参照と読む", () => {
    expect(referenceIn("n")(ENTRY)).toEqual({ kind: "reference", notation: "n" });
  });
});

describe("refusedWith", () => {
  // ----- 正常系 -----
  it("何が書かれていても、直し方を添えて、書いてはいけないと読む", () => {
    expect(refusedWith("外す")(ENTRY)).toEqual({ advice: "外す", kind: "refused" });
  });
});

describe("shapeUnder", () => {
  const child = keysOf({ b: null });
  const unknown = keysOf({});

  // ----- 正常系 -----
  it.each([
    ["参照の無い場所", null, null],
    ["値の場所", LEAF, unknown],
    ["名前の並ぶ場所", namesOf(child), child],
    ["項目の並ぶ場所の、知っている項目", keysOf({ a: child }), child],
    ["項目の並ぶ場所の、参照の無い項目", keysOf({ a: null }), null],
    ["項目の並ぶ場所の、知らない項目", keysOf({ b: child }), unknown],
  ])("%sの中身の形を返す", (_, shape, expected) => {
    expect(shapeUnder(shape, "a")).toEqual(expected);
  });
});

describe("isLeaf", () => {
  // ----- 正常系 -----
  it.each([
    ["値の場所", LEAF, true],
    ["項目の並ぶ場所", keysOf({}), false],
    ["参照の無い場所", null, false],
  ])("%sかを見分ける", (_, shape, expected) => {
    expect(isLeaf(shape)).toBe(expected);
  });
});

describe("isNames", () => {
  // ----- 正常系 -----
  it.each([
    ["名前の並ぶ場所", namesOf(LEAF), true],
    ["項目の並ぶ場所", keysOf({}), false],
    ["値の場所", LEAF, false],
    ["参照の無い場所", null, false],
  ])("%sかを見分ける", (_, shape, expected) => {
    expect(isNames(shape)).toBe(expected);
  });
});
