import { describe, expect, it } from "vitest";

import {
  lineNumberAt,
  misplacedAdvice,
  type ReferenceNotation,
  readReferences,
  rewriteMatches,
} from "./yaml-references";
import type { YamlValue } from "./yaml-values";

/** `uses: <値>` の行を捕まえる。 */
const pattern = (): RegExp => /^([ \t]*uses: )(\S+)$/gm;

/** 一致した値をそのまま参照と読む書き方。 */
const USES: ReferenceNotation = { name: "uses", pattern, textOf: (match) => match[2] };

/** 参照 1 件を組む。行番号は突き合わせに使わない。 */
const at = (offset: number, value: string | undefined, misplaced = false): YamlValue => ({
  line: 1,
  misplaced,
  notation: misplaced ? undefined : "uses",
  offset,
  value,
});

describe("readReferences", () => {
  // ----- 正常系 -----
  it("範囲の中に同じ値の参照がある一致だけを、書かれた順に読む", () => {
    const data = "uses: a\nuses: b\nuses: c\n";

    const { read, unread } = readReferences(data, [USES], [at(16, "c"), at(0, "a")]);

    expect(read.map(({ index, 2: value }) => [index, value])).toEqual([
      [0, "a"],
      [16, "c"],
    ]);
    expect(unread).toEqual([]);
  });

  it("字下げのある一致も、キーの位置で読む", () => {
    expect(readReferences("  uses: a\n", [USES], [at(2, "a")]).read).toHaveLength(1);
  });

  it("参照が無ければ、一致があっても何も読まない", () => {
    expect(readReferences("uses: a\n", [USES], [])).toEqual({ read: [], unread: [] });
  });

  it("書き方が複数あっても、それぞれの行を書かれた順に読む", () => {
    const image: ReferenceNotation = {
      ...USES,
      name: "image",
      pattern: () => /^(image: )(\S+)$/gm,
    };
    const references = [at(0, "a"), { ...at(8, "b"), notation: "image" }, at(17, "c")];

    const { read, unread } = readReferences(
      "uses: a\nimage: b\nuses: c\n",
      [image, USES],
      references,
    );

    expect(read.map(({ index }) => index)).toEqual([0, 8, 17]);
    expect(unread).toEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    ["値が違う", at(8, "b")],
    ["一致より前にある", at(7, "a")],
    ["一致より後ろにある", at(15, "a")],
    ["値を読めない", at(8, undefined)],
    ["参照の場所か決められない", at(8, "a", true)],
    ["書き方の違う", { ...at(8, "a"), notation: "image" }],
  ])("%s参照は、読めていない側に挙げ、一致も読まない", (_, reference) => {
    expect(readReferences("name: x\nuses: a\n", [USES], [reference])).toEqual({
      read: [],
      unread: [reference],
    });
  });

  it("固定できない値の一致は、同じ場所に参照があっても読まない", () => {
    const references = [at(0, "a"), at(0, undefined)];

    expect(readReferences("uses: a\n", [{ ...USES, textOf: () => undefined }], references)).toEqual(
      {
        read: [],
        unread: references,
      },
    );
  });
});

describe("misplacedAdvice", () => {
  // ----- 正常系 -----
  it("落とした理由と、書く場所を変える・一覧に足す・分けて書くという直し方を伝える", () => {
    const advice = misplacedAdvice("image", "places.ts");

    expect(advice).toContain("この場所の image は、参照かどうかを決められないので落としました");
    expect(advice).toContain("固定できる場所に書いて");
    expect(advice).toContain("places.ts の一覧に足して");
    expect(advice).toContain("分けて書いて");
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

  // ----- 異常系 -----
  it.each([
    ["重なる", [0, 0]],
    ["順に並んでいない", [1, 0]],
  ])("一致が%sとき、書き換えずに落とす", (_, order) => {
    const data = "uses: a\nuses: b\n";
    const all = [...data.matchAll(pattern())];
    const matches = order.map((position) => all[position]).filter((match) => match !== undefined);

    expect(() => rewriteMatches(data, matches, () => "x")).toThrow("重なっているか");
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
