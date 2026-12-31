import { describe, expect, it } from "vitest";

import { clipScopeName, scopeNameKeyOf } from "./scope-name";

const sizeOf = (name: string) => new TextEncoder().encode(JSON.stringify(name)).length;

describe("scopeNameKeyOf", () => {
  // ----- 正常系 -----
  it.each([
    ["category", "category:c-1"],
    ["product", "product:p-1"],
    ["all", "all:"],
    ["", ":"],
  ] as const)("種類が「%s」なら、%s を鍵にする", (kind, key) => {
    expect(
      scopeNameKeyOf({ kind, categoryId: "c-1", productId: "p-1", productName: "りんご" }),
    ).toBe(key);
  });
});

describe("clipScopeName", () => {
  // ----- 正常系 -----
  it.each([
    ["空", ""],
    ["短い名前", "食品"],
    ["引用符を含めて 119 バイト", "x".repeat(117)],
    ["引用符を含めて 120 バイト", "x".repeat(118)],
  ])("%sは、そのまま返す", (_, name) => {
    expect(clipScopeName(name)).toBe(name);
  });

  // ----- 異常系 -----
  it("121 バイトの名前は、省略の印を含めて 120 バイトに縮める", () => {
    const clipped = clipScopeName("x".repeat(119));

    expect(clipped).toBe(`${"x".repeat(115)}…`);
    expect(sizeOf(clipped)).toBe(120);
  });

  it.each([
    ["日本語", "あ", 38],
    ["絵文字", "👨‍👩‍👧‍👦", 4],
    ["エスケープされる引用符", '"', 57],
    ["エスケープされる改行", "\n", 57],
  ])("%sの途中では切らない", (_, character, count) => {
    const clipped = clipScopeName(character.repeat(100));

    expect(clipped).toBe(`${character.repeat(count)}…`);
    expect(sizeOf(clipped)).toBeLessThanOrEqual(120);
  });
});
