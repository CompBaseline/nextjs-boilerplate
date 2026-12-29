import { describe, expect, it } from "vitest";
import { LineCounter, Scalar } from "yaml";

import {
  keysOf,
  lineOfNode,
  namesOf,
  REFERENCE,
  type YamlQuery,
  type YamlValue,
  yamlValues,
} from "./yaml-values";

/** `uses` が参照で、`with` の中に参照が無い場所。 */
const BODY = keysOf({ steps: keysOf({ uses: REFERENCE }), uses: REFERENCE, with: null });

/** 根と `a`、`jobs` の名前の下に `uses` を書ける定義。 */
const USES: YamlQuery = {
  key: "uses",
  isExtension: (name) => name.startsWith("x-"),
  root: keysOf({ a: BODY, jobs: namesOf(BODY), uses: REFERENCE, with: null }),
};

/** 参照の場所か決められない値だけを取り出す。 */
const misplaced = (source: string): YamlValue[] =>
  yamlValues(source, USES).filter((value) => value.misplaced);

describe("REFERENCE", () => {
  // ----- 正常系 -----
  it("その場所の値を、参照として返させる", () => {
    const query = { ...USES, root: keysOf({ uses: REFERENCE }) };

    expect(yamlValues("uses: x\n", query)).toEqual([
      { line: 1, misplaced: false, offset: 0, value: "x" },
    ]);
  });
});

describe("keysOf", () => {
  // ----- 正常系 -----
  it("項目ごとの形を引けるようにする", () => {
    const child = keysOf({});

    expect(keysOf({ a: child, b: null })).toEqual({
      kind: "keys",
      keys: new Map([
        ["a", child],
        ["b", null],
      ]),
    });
  });
});

describe("namesOf", () => {
  // ----- 正常系 -----
  it("どの名前にも同じ形を当てる", () => {
    const each = keysOf({});

    expect(namesOf(each)).toEqual({ kind: "names", each });
  });
});

describe("lineOfNode", () => {
  // ----- 異常系 -----
  it.each([
    ["読んだ文書に由来しないノード", new Scalar("a")],
    ["ノードでない値", "a"],
  ])("%sを落とす", (_, node) => {
    expect(() => lineOfNode(new LineCounter(), node)).toThrow("YAML のノードが位置を持ちません");
  });
});

describe("yamlValues", () => {
  // ----- 正常系 -----
  it("参照の場所に書かれた値を、行の順に返す", () => {
    const source = "jobs:\n  a:\n    uses: x\n  b:\n    steps:\n      - uses: y\na:\n  uses: z\n";

    expect(yamlValues(source, USES)).toMatchObject([
      { line: 3, misplaced: false, value: "x" },
      { line: 6, misplaced: false, value: "y" },
      { line: 8, misplaced: false, value: "z" },
    ]);
  });

  it.each([
    ["値の引用符", 'uses: "x"\n'],
    ["キーの引用符", '"uses": x\n'],
    ["flow mapping", "{ name: n, uses: x }\n"],
    ["anchor", "uses: &a x\n"],
    ["次の行に置いた値", "uses:\n  x\n"],
    ["折りたたみ", "uses: >-\n  x\n"],
  ])("%s を使った書き方でも同じ値を返す", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 1, misplaced: false, value: "x" }]);
  });

  it("alias は、指す先の値を返す", () => {
    expect(yamlValues("name: &a x\nuses: *a\n", USES)).toMatchObject([{ line: 2, value: "x" }]);
  });

  it("コメントと、文字列の中に書かれたキーを数えない", () => {
    expect(yamlValues("# uses: x\nrun: |\n  uses: y\n", USES)).toEqual([]);
  });

  it("キーが始まる文字位置を返す", () => {
    expect(yamlValues('b: 1\na: { "uses": x }\n', USES)).toEqual([
      { line: 2, misplaced: false, offset: 10, value: "x" },
    ]);
  });

  it.each([
    ["直下", "a:\n  with:\n    uses: x\n"],
    ["奥", "a:\n  with:\n    b:\n      - uses: x\n"],
  ])("参照の無い場所の%sに書かれた値は返さない", (_, source) => {
    expect(yamlValues(source, USES)).toEqual([]);
  });

  it("読まれない項目の中は見ない", () => {
    expect(yamlValues("x-a:\n  uses: x\na:\n  x-b:\n    uses: x\n", USES)).toEqual([]);
  });

  it.each([
    ["マッピング", "jobs:\n  uses:\n    steps:\n      - uses: x\n"],
    ["並び", "jobs:\n  uses:\n    -\n      uses: x\n"],
  ])("利用者が付けた名前がキーと同じで値が%sなら、値に数えず中を見る", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 4, misplaced: false, value: "x" }]);
  });

  it.each(["with", "jobs", "x-a", "constructor"])(
    "利用者が付けた名前の %s を、同じ名前の項目と読み違えない",
    (name) => {
      const source = `jobs:\n  ${name}:\n    with:\n      uses: a\n    uses: x\n`;

      expect(yamlValues(source, USES)).toMatchObject([{ line: 5, misplaced: false, value: "x" }]);
    },
  );

  it.each([
    ["alias", "x-a:\n  with:\n    w: &a\n      uses: x\njobs:\n  b: *a\n"],
    ["<<", "x-a:\n  with:\n    w: &a\n      uses: x\njobs:\n  b:\n    <<: *a\n"],
    ["並びの <<", "x-a:\n  with:\n    w: &a\n      uses: x\njobs:\n  b:\n    <<: [*a]\n"],
  ])("読まれない項目の奥にある定義でも、%s で参照の場所に取り込まれれば返す", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([{ line: 4, misplaced: false, value: "x" }]);
  });

  it.each([
    ["<<", "", "<<"],
    ["YAML 1.1 の <<", "%YAML 1.1\n---\n", "<<"],
  ])("名前の並ぶ場所で %s が取り込んだものも、名前として読む", (_, head, key) => {
    const source = `${head}x-a: &a\n  with:\n    uses: x\njobs:\n  ${key}: *a\n`;

    expect(yamlValues(source, USES)).toMatchObject([{ misplaced: false, value: "x" }]);
  });

  it.each([
    ["二重引用符の付いた", '"<<"'],
    ["単引用符の付いた", "'<<'"],
  ])("%s << は、取り込みではなく名前として読む", (_, key) => {
    expect(yamlValues(`uses: x\nwith:\n  ${key}: y\n`, USES)).toMatchObject([
      { line: 1, misplaced: false, value: "x" },
    ]);
    expect(misplaced(`x-a: &a\n  uses: x\na:\n  ${key}: *a\n`)).toMatchObject([{ line: 2 }]);
  });

  it("参照の無い場所で << が取り込んだ値は返さない", () => {
    expect(yamlValues("x-a: &a\n  uses: x\nwith:\n  <<: *a\n", USES)).toEqual([]);
  });

  it("上書きされて使われない値も返す", () => {
    const source = "x-a: &a\n  uses: x\na:\n  <<: *a\n  uses: y\n";

    expect(yamlValues(source, USES)).toMatchObject([
      { line: 2, misplaced: false, value: "x" },
      { line: 5, misplaced: false, value: "y" },
    ]);
  });

  it("同じ定義を何度取り込んでも 1 件と数える", () => {
    expect(yamlValues("x-a: &a\n  uses: x\na: *a\njobs: { b: *a }\n", USES)).toMatchObject([
      { line: 2, misplaced: false, value: "x" },
    ]);
  });

  it("先に参照の無い場所でたどった定義でも、違う場所でたどり直す", () => {
    const source = "x-a: &a\n  b:\n    uses: x\nwith: *a\njobs: *a\n";

    expect(yamlValues(source, USES)).toMatchObject([{ line: 3, misplaced: true }]);
  });

  it("YAML の版によって真偽値になるキーも、書かれた綴りの項目として読む", () => {
    const query = { ...USES, root: keysOf({ on: null }) };

    expect(yamlValues("%YAML 1.1\n---\non:\n  uses: x\n", query)).toEqual([]);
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
    ["書かれていない項目の中", "b:\n  uses: x\n"],
    ["書かれていない項目の奥", "b: { c: [{ with: {\n  uses: x } }] }\n"],
    ["根が並びの定義の、知らない項目の中", "- b:\n    uses: x\n"],
    ["キーがマッピングの項目の中", "? { a: b }\n: uses: x\n"],
    ["参照の値の中", "uses:\n  uses: x\n"],
    ["並びの参照の値の中", "uses:\n- uses: x\n"],
    ["参照の場所と、参照の無い場所の両方", "a: &a\n  uses: x\nwith: *a\n"],
    [
      "参照の場所と、参照の無い場所の x- で始まる名前の両方",
      "a: &a\n  uses: x\nwith: { x-b: *a }\n",
    ],
    ["参照の場所と、知らない項目の両方", "a: &a\n  uses: x\nb: *a\n"],
  ])("%sに書かれた値を、参照の場所か決められないと示す", (_, source) => {
    expect(misplaced(source)).toMatchObject([{ line: 2, value: "x" }]);
  });

  it("名前の並ぶ場所で、キーに値が書かれていれば、参照の場所か決められないと示す", () => {
    expect(misplaced("jobs:\n  uses: x\n")).toMatchObject([{ line: 2, value: "x" }]);
  });

  it.each([
    ["値が無い", "uses:\n"],
    ["値が文字列でない", "uses: 1\n"],
    ["値が並び", "uses: [x]\n"],
    ["値が空の並び", "uses: []\n"],
    ["値がマッピング", "uses: { a: x }\n"],
  ])("%sとき、値を undefined にして返す", (_, source) => {
    expect(yamlValues(source, USES)).toMatchObject([
      { line: 1, misplaced: false, value: undefined },
    ]);
  });

  it.each([
    ["キー", "!!str uses: y"],
    ["引用符の付いたキー", '!a "uses": y'],
    ["値", "uses: !!str y"],
    ["空の値", "uses: !!null"],
    ["参照でない値", "with: { b: !reset c }"],
    ["読まれない項目の値", "x-a: !a b"],
    ["並び", "steps: !!seq [{ uses: y }]"],
    ["中身の読み方を変える並び", "steps: !!omap [{ uses: y }]"],
    ["並びの要素", "steps: [! y]"],
    ["マッピング", "a: !override { uses: y }"],
    ["宣言した短縮形の値", "uses: !e!str y"],
    ["省かずに書いた値", "uses: !<tag:yaml.org,2002:str> y"],
    ["<<", "!!merge <<: { uses: y }"],
    ["取り込めない値を持つ <<", "! <<: y"],
    ["引用符の付いた <<", "!!str '<<': { uses: y }"],
  ])("タグの付いた%sがあれば、直し方を添えて、値の読めない 1 件として返す", (_, tagged) => {
    const source = `%TAG !e! tag:yaml.org,2002:\n---\nuses: x\nb:\n  ${tagged}\n`;

    expect(yamlValues(source, USES)).toEqual([
      {
        advice: expect.stringMatching(/タグを外してください.*取り込みになります/),
        line: 5,
        misplaced: false,
        offset: expect.any(Number),
        value: undefined,
      },
    ]);
  });

  it.each([
    ["構文が誤っている", "uses: x\nc: [\n", 3, 13],
    ["指す先の無い alias がある", "uses: x\nb: *a\nc: *d\n", 2, 11],
    ["<< の値がマッピングでない", "uses: x\nb:\n  <<: a\n", 3, 13],
    ["<< の並びにマッピングでないものがある", "uses: x\nb:\n  <<: [{ a: b }, c]\n", 3, 13],
  ])("%sとき、その場所を値の読めない 1 件として返す", (_, source, line, offset) => {
    expect(yamlValues(source, USES)).toEqual([
      { line, misplaced: false, offset, value: undefined },
    ]);
  });
});
