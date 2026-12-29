import { describe, expect, it } from "vitest";

import { lineNumberAt, readReferences, rewriteMatches } from "./yaml-references";

/** `uses: <値>` の行を捕まえる。 */
const pattern = (): RegExp => /^([ \t]*uses: )(\S+)$/gm;

/** 一致した値をそのまま返す。 */
const textOf = (match: RegExpExecArray): string | undefined => match[2];

describe("readReferences", () => {
  // ----- 正常系 -----
  it("同じ行に同じ値の参照がある一致だけを、書かれた順に読む", () => {
    const data = "uses: a\nuses: b\nuses: c\n";
    const references = [
      { line: 3, value: "c" },
      { line: 1, value: "a" },
    ];

    const { read, unread } = readReferences(data, pattern(), references, textOf);

    expect(read.map(({ index, 2: value }) => [index, value])).toEqual([
      [0, "a"],
      [16, "c"],
    ]);
    expect(unread).toEqual([]);
  });

  it("参照が無ければ、一致があっても何も読まない", () => {
    expect(readReferences("uses: a\n", pattern(), [], textOf)).toEqual({ read: [], unread: [] });
  });

  // ----- 異常系 -----
  it.each([
    ["値が違う", { line: 1, value: "b" }],
    ["行が違う", { line: 2, value: "a" }],
    ["値を読めない", { line: 1, value: undefined }],
  ])("%s参照は、読めていない側に挙げ、一致も読まない", (_, reference) => {
    expect(readReferences("uses: a\n", pattern(), [reference], textOf)).toEqual({
      read: [],
      unread: [reference],
    });
  });

  it("固定できない値の一致は、同じ行に参照があっても読まない", () => {
    const references = [
      { line: 1, value: "a" },
      { line: 1, value: undefined },
    ];

    expect(readReferences("uses: a\n", pattern(), references, () => undefined)).toEqual({
      read: [],
      unread: references,
    });
  });
});

describe("rewriteMatches", () => {
  // ----- 正常系 -----
  it("渡した一致だけを置き換え、ほかの行と前後の文字を保つ", () => {
    const data = "# 前\nuses: a\nuses: b\nuses: c\n# 後";
    const [first, , third] = [...data.matchAll(pattern())];
    const matches = [first, third].filter((match) => match !== undefined);

    expect(rewriteMatches(data, matches, (match) => `${match[0]}@1`)).toBe(
      "# 前\nuses: a@1\nuses: b\nuses: c@1\n# 後",
    );
  });

  it("置き換える文字列の $ を、そのまま書く", () => {
    const data = "uses: a\n";

    expect(rewriteMatches(data, [...data.matchAll(pattern())], () => "$1$&")).toBe("$1$&\n");
  });

  it("一致が無ければ、内容をそのまま返す", () => {
    expect(rewriteMatches("a\n", [], () => "b")).toBe("a\n");
  });
});

describe("lineNumberAt", () => {
  // ----- 正常系 -----
  it.each([
    [0, 1],
    [1, 1],
    [2, 2],
    [3, 3],
  ])("文字位置 %i を %i 行目と数える", (index, line) => {
    expect(lineNumberAt("a\n\nb", index)).toBe(line);
  });
});
