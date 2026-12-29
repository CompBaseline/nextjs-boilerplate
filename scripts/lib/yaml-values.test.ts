import { describe, expect, it } from "vitest";
import { LineCounter, Scalar } from "yaml";

import { HARMLESS, keysOf, namesOf, referenceIn, refusedWith, type YamlEntry } from "./yaml-shapes";
import { lineOfNode, type YamlQuery, type YamlValue, yamlValues } from "./yaml-values";

const REFERENCE = referenceIn("n");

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

  it("知らせた書き方の名前を、参照に添えて返す", () => {
    const query = { ...USES, root: keysOf({ a: referenceIn("a"), b: referenceIn("b") }) };

    expect(yamlValues("a: x\nb: y\n", query)).toMatchObject([
      { misplaced: false, notation: "a", value: "x" },
      { misplaced: false, notation: "b", value: "y" },
    ]);
  });

  it("集めるキーと違う名前の場所も、読み方が決まっていれば読む", () => {
    const query = { ...USES, root: namesOf(REFERENCE) };

    expect(yamlValues("a: x\n<<: { b: y }\n", query)).toMatchObject([
      { line: 1, value: "x" },
      { line: 2, value: "y" },
    ]);
  });

  it.each([
    ["引用符の無い文字列", "a: x", { name: "a", plain: "x", value: "x" }],
    ["引用符の付いた文字列", 'a: "x"', { name: "a", plain: undefined, value: "x" }],
    ["文字列でない値", "a: False", { name: "a", plain: "False", value: undefined }],
    ["alias", "x-a: &a x\na: *a", { name: "a", plain: "x", value: "x" }],
    ["並び", "a: [x]", { name: "a", plain: undefined, value: undefined }],
  ])("%sを、キーと綴りを添えて読み方へ渡す", (_, source, expected) => {
    const seen: YamlEntry[] = [];
    const leaf = (entry: YamlEntry) => {
      seen.push(entry);

      return HARMLESS;
    };

    expect(yamlValues(source, { ...USES, root: keysOf({ a: leaf }) })).toEqual([]);
    expect(seen).toEqual([expected]);
  });

  it.each([
    ["マッピングの代わりの値", "a: x\n", 1],
    ["並びの要素", "a:\n  - x\n", 2],
    ["並びの alias", "x-a: &x x\na:\n  - *x\n", 3],
  ])("%sを、その形で決めた読み方で読む", (_, source, line) => {
    const query = { ...USES, root: keysOf({ a: keysOf({ uses: REFERENCE }, REFERENCE) }) };

    expect(yamlValues(source, query)).toMatchObject([{ line, misplaced: false, value: "x" }]);
  });

  it.each([
    ["読み方の無い場所の値", "jobs: x\n"],
    ["読み方の無い場所の並びの値", "jobs: [x]\n"],
    ["値の無い所", "s:\n"],
    ["並びの、値の無い要素", "s: [~]\n"],
  ])("%sは返さない", (_, source) => {
    const query = { ...USES, root: keysOf({ jobs: namesOf(BODY), s: keysOf({}, REFERENCE) }) };

    expect(yamlValues(source, query)).toEqual([]);
  });

  it("マッピング全体の読み方へ、直下のキーと文字列の値を渡す", () => {
    const seen: [string, string | undefined][][] = [];
    const root = keysOf({
      a: keysOf({ d: REFERENCE }, undefined, (values) => {
        seen.push([...values]);

        return HARMLESS;
      }),
    });

    expect(
      yamlValues("x-a: &x x\na: { b: *x, c: 1, <<: { d: y } }\n", { ...USES, root }),
    ).toMatchObject([{ line: 2, misplaced: false, value: "y" }]);
    expect(seen).toEqual([
      [
        ["b", "x"],
        ["c", undefined],
        ["<<", undefined],
      ],
    ]);
  });

  it("参照でないと決まった場所のものは、集めるキーと同じ名前でも返さない", () => {
    expect(yamlValues("uses: x\n", { ...USES, root: namesOf(() => HARMLESS) })).toEqual([]);
  });

  it("コメントと、文字列の中に書かれたキーを数えない", () => {
    expect(yamlValues("# uses: x\nrun: |\n  uses: y\n", USES)).toEqual([]);
  });

  it("キーが始まる文字位置を返す", () => {
    expect(yamlValues('b: 1\na: { "uses": x }\n', USES)).toEqual([
      { line: 2, misplaced: false, notation: "n", offset: 10, value: "x" },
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

  it("書いてはいけない場所のものを、直し方を添えて、値の読めない 1 件として返す", () => {
    const query = { ...USES, root: keysOf({ a: refusedWith("外す") }) };

    expect(yamlValues("a: x\n", query)).toMatchObject([
      { advice: "外す", line: 1, misplaced: false, notation: undefined, value: undefined },
    ]);
  });

  it("マッピング全体が書いてはいけない形なら、直し方を添えて返す", () => {
    const root = keysOf({ a: keysOf({}, undefined, () => ({ advice: "外す", kind: "refused" })) });

    expect(yamlValues("a:\n  b: x\n", { ...USES, root })).toMatchObject([
      { advice: "外す", line: 1, value: undefined },
    ]);
  });

  it.each([
    ["先", "a: *a\nb: *a\n"],
    ["後", "b: *a\na: *a\n"],
  ])(
    "参照の場所と、書いてはいけない場所の両方で使われたものは、書いてはいけない側が%sでも落とす",
    (_, uses) => {
      const root = keysOf({
        a: keysOf({ c: refusedWith("外す") }),
        b: keysOf({ c: REFERENCE }),
        d: keysOf({}),
      });

      expect(yamlValues(`d: &a\n  c: x\n${uses}`, { ...USES, root })).toMatchObject([
        { advice: "外す", line: 2, value: undefined },
      ]);
    },
  );

  it("集めるキーと違う名前の参照を、参照の無い場所でも使っていれば、決められないと示す", () => {
    const query = { ...USES, root: keysOf({ a: namesOf(REFERENCE), with: null }) };

    expect(yamlValues("a: &a\n  b: x\nwith: *a\n", query)).toMatchObject([
      { line: 2, misplaced: true, value: "x" },
    ]);
  });

  it("書き方の違う参照の場所の両方で使われたものは、参照の場所か決められないと示す", () => {
    const root = keysOf({ a: keysOf({ c: referenceIn("a") }), b: keysOf({ c: referenceIn("b") }) });

    expect(yamlValues("a: &a\n  c: x\nb: *a\n", { ...USES, root })).toMatchObject([
      { line: 2, misplaced: true, notation: undefined },
    ]);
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
    ["タグ", "uses: x\nb: !a c\n", "タグを外して"],
    ["見えない文字", "uses: x\n# \u0085\n", "U+0085"],
  ])("%sがあれば、直し方を添えて、値の読めない 1 件として返す", (_, source, advice) => {
    expect(yamlValues(source, USES)).toMatchObject([
      { advice: expect.stringContaining(advice), line: 2, misplaced: false, value: undefined },
    ]);
  });

  it("構文の誤りより、読み方が分かれる書き方を先に挙げる", () => {
    expect(yamlValues("a: [\nb: !c d\n", USES)).toMatchObject([
      { advice: expect.stringContaining("タグを外して"), line: 2 },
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
