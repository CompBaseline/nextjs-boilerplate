import { describe, expect, it } from "vitest";
import { LineCounter, Scalar } from "yaml";

import { lineOfNode, type YamlQuery, yamlErrorLine, yamlValues } from "./yaml-values";

/** 除く場所を持たずに `uses` を集める。 */
const USES: YamlQuery = { key: "uses", freeForm: () => false, named: (name) => name === "jobs" };

/** `with` の中を除いて `uses` を集める。 */
const OUTSIDE_WITH: YamlQuery = { ...USES, freeForm: (name) => name === "with" };

describe("lineOfNode", () => {
  // ----- 異常系 -----
  it.each([
    ["読んだ文書に由来しないノード", new Scalar("a")],
    ["ノードでない値", "a"],
  ])("%sを落とす", (_, node) => {
    expect(() => lineOfNode(new LineCounter(), node)).toThrow("YAML のノードが位置を持ちません");
  });
});

describe("yamlErrorLine", () => {
  // ----- 正常系 -----
  it("YAML として読めれば undefined を返す", () => {
    expect(yamlErrorLine("a: 1\n")).toBeUndefined();
    expect(yamlErrorLine("")).toBeUndefined();
  });

  // ----- 異常系 -----
  it("YAML として読めなければ、その行を返す", () => {
    expect(yamlErrorLine("a: 1\nb: [\n")).toBe(3);
  });

  it("指す先の無い alias があれば、最初のものの行を返す", () => {
    expect(yamlErrorLine("a: &x 1\nb: *x\nc: *y\nd: *z\n")).toBe(3);
  });
});

describe("yamlValues", () => {
  // ----- 正常系 -----
  it("深さを問わず、キーのある行と値を書かれた順に返す", () => {
    const source = "jobs:\n  a:\n    uses: x\n  b:\n    steps:\n      - uses: y\n";

    expect(yamlValues(source, USES)).toMatchObject([
      { line: 3, value: "x" },
      { line: 6, value: "y" },
    ]);
  });

  it.each([
    ["値の引用符", 'uses: "x"\n'],
    ["キーの引用符", '"uses": x\n'],
    ["flow mapping", "{ name: n, uses: x }\n"],
    ["anchor", "uses: &a x\n"],
    ["タグ", "uses: !!str x\n"],
    ["次の行に置いた値", "uses:\n  x\n"],
    ["折りたたみ", "uses: >-\n  x\n"],
  ])("%s を使った書き方でも同じ値を返す", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 1, value: "x" }]);
  });

  it("alias は、指す先の値を返す", () => {
    expect(yamlValues("name: &a x\nuses: *a\n", USES)).toMatchObject([{ line: 2, value: "x" }]);
  });

  it("コメントと、文字列の中に書かれたキーを数えない", () => {
    const source = "# uses: x\nrun: |\n  uses: y\n";

    expect(yamlValues(source, USES)).toEqual([]);
  });

  it("キーが始まる文字位置を返す", () => {
    expect(yamlValues('a: 1\nb: { "uses": x }\n', USES)).toEqual([
      { line: 2, offset: 10, value: "x" },
    ]);
  });

  it.each([
    ["マッピング", "jobs:\n  uses:\n    steps:\n      - uses: x\n"],
    ["並び", "jobs:\n  uses:\n    -\n      uses: x\n"],
  ])("利用者が付けた名前がキーと同じで値が%sなら、値に数えず中を見る", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 4, value: "x" }]);
  });

  it("中のキーを利用者が決めるマッピングは見ない", () => {
    expect(yamlValues("a:\n  with:\n    uses: x\n", OUTSIDE_WITH)).toEqual([]);
  });

  it("利用者が付けた名前なら、除くキーと同じでも中を見る", () => {
    expect(yamlValues("jobs:\n  with:\n    uses: x\n", OUTSIDE_WITH)).toMatchObject([
      { line: 3, value: "x" },
    ]);
  });

  it.each([
    ["alias", "x:\n  with:\n    w: &a\n      uses: x\njobs:\n  b: *a\n"],
    ["<<", "x:\n  with:\n    w: &a\n      uses: x\njobs:\n  b:\n    <<: *a\n"],
    ["並びの <<", "x:\n  with:\n    w: &a\n      uses: x\njobs:\n  b:\n    <<: [*a]\n"],
  ])("除くマッピングの奥にある定義でも、%s で外から取り込まれれば見る", (_, source) => {
    expect(yamlValues(source, OUTSIDE_WITH)).toMatchObject([{ line: 4, value: "x" }]);
  });

  it.each([
    ["<<", "", "<<"],
    ["YAML 1.1 の <<", "%YAML 1.1\n---\n", "<<"],
    ["タグの付いた <<", "", "!!merge <<"],
  ])("利用者が付けた名前を %s で取り込んでも、除くキーとは読まない", (_, head, key) => {
    const source = `${head}x: &a\n  with:\n    uses: x\njobs:\n  ${key}: *a\n`;

    expect(yamlValues(source, OUTSIDE_WITH)).toMatchObject([{ value: "x" }]);
  });

  it("除くマッピングに anchor が付いていても、使われなければ見ない", () => {
    expect(yamlValues("with: &a\n  uses: x\n", OUTSIDE_WITH)).toEqual([]);
  });

  it("同じ定義を何度取り込んでも 1 件と数える", () => {
    expect(yamlValues("a: &a\n  uses: x\nb: *a\nc: *a\n", USES)).toMatchObject([
      { line: 2, value: "x" },
    ]);
  });

  it("名前の並ぶ場所とほかの場所から同じ定義を取り込んでも、1 件と数える", () => {
    expect(yamlValues("a: &a\n  uses: x\njobs: *a\n", USES)).toMatchObject([
      { line: 2, value: "x" },
    ]);
  });

  it("キーがマッピングでも、値の中を見る", () => {
    expect(yamlValues("? { a: b }\n: uses: x\n", USES)).toMatchObject([{ line: 2, value: "x" }]);
  });

  it("alias で書かれたキーを、指す先の名前で読む", () => {
    expect(yamlValues("name: &k uses\n*k : x\n", USES)).toMatchObject([{ line: 2, value: "x" }]);
  });

  it("集めるキーでないものを、文字列でなくても読み飛ばす", () => {
    expect(yamlValues("1: a\n? [b]\n: c\nuses: x\n", USES)).toMatchObject([
      { line: 4, value: "x" },
    ]);
  });

  // ----- 異常系 -----
  it.each([
    ["値が無い", "uses:\n"],
    ["値が文字列でない", "uses: 1\n"],
    ["値が並び", "uses: [x]\n"],
    ["値が空の並び", "uses: []\n"],
    ["値がマッピング", "uses: { a: x }\n"],
    ["alias の指す先が無い", "uses: *a\n"],
  ])("%sとき、値を undefined にして返す", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 1, value: undefined }]);
  });

  it.each([
    ["構文が誤っている", "uses: x\nc: [\n", 3, 13],
    ["参照の外に、指す先の無い alias がある", "uses: x\nc: *a\n", 2, 11],
  ])("%sとき、その場所を値の読めない 1 件として返す", (_, source, line, offset) => {
    expect(yamlValues(source, USES)).toEqual([{ line, offset, value: undefined }]);
  });
});
