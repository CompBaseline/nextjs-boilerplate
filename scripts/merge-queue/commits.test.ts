import { describe, expect, it } from "vitest";

import { mergeGroupHeads } from "./commits";

const base = "a".repeat(40);
const first = "b".repeat(40);
const second = "c".repeat(40);
const firstPr = "d".repeat(40);
const secondPr = "e".repeat(40);

describe("mergeGroupHeads", () => {
  it("先行する PR を含め、base から head までの PR の先端を順に返す", () => {
    expect(
      mergeGroupHeads(`${first} ${base} ${firstPr}\n${second} ${first} ${secondPr}`, base, second),
    ).toEqual([firstPr, secondPr]);
  });

  it.each([
    [`${second} ${first} ${secondPr}`, second],
    [`${first} ${base}`, first],
    [`${first} ${base} ${firstPr} ${secondPr}`, first],
    [`${first} ${base} invalid`, first],
    [`${first} ${base} ${firstPr}`, second],
    ["", second],
  ])("不完全な履歴 %s を通さない", (history, head) => {
    expect(() => mergeGroupHeads(history, base, head)).toThrow();
  });

  it("不完全なイベントの SHA を拒否する", () => {
    expect(() => mergeGroupHeads("", "main", second)).toThrow();
  });
});
