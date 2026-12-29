import { describe, expect, it } from "vitest";

import { refusedAt } from "./yaml-source";

describe("refusedAt", () => {
  // ----- 正常系 -----
  it.each([
    ["タブ、LF、CRLF", "a: b\t# c\r\nd: e\n"],
    ["先頭の BOM", "\uFEFFa: b\n"],
    ["日本語と絵文字", "# 説明 😀\na: 値\n"],
    ["コメントの中の !", "# !!str\na: b # !c\n"],
    ["引用符の中の !", "a: '!b'\nc: \"!!d\"\n"],
    ["値の途中の !", "a: b !c\nd: e!f\n"],
    ["複数行の本文の行頭の !", "a: |\n  !b\n  !!c\n"],
    ["複数行の値の行頭の !", "a: b\n  !c\n"],
    ["使われない短縮形の宣言", "%TAG !e! tag:example.com,2000:\n---\na: b\n"],
    ["空白を続けて明示したキー", "a: { ? b: c }\n? d\n: e\n"],
    ["引用符の中の ?", "a: '?b'\n\"?c\": d\n"],
    ["コメントの中の ?", "# ?a\nb: c # ?d\n"],
    ["複数行の本文の行頭の ?", "a: |\n  ?b\n"],
    ["値の途中の ?", "a: b?c\n"],
    ["空の本文", ""],
  ])("%sは、そのまま通す", (_, source) => {
    expect(refusedAt(source)).toBeUndefined();
  });

  // ----- 異常系 -----
  it.each([
    ["LF の続かない CR", "\r", "U+000D"],
    ["NUL", "\u0000", "U+0000"],
    ["改ページ", "\f", "U+000C"],
    ["ESC", "\u001B", "U+001B"],
    ["DEL", "\u007F", "U+007F"],
    ["NEL", "\u0085", "U+0085"],
    ["C1 の終わり", "\u009F", "U+009F"],
    ["行の区切り", "\u2028", "U+2028"],
    ["段落の区切り", "\u2029", "U+2029"],
    ["先頭以外の BOM", "\uFEFF", "U+FEFF"],
  ])("%sを、コメントや文字列の中でも、番号と直し方を添えて挙げる", (_, character, code) => {
    const advice = expect.stringContaining(`${code} があります。改行なら LF か CRLF にし`);

    expect(refusedAt(`# b${character}c\n`)).toEqual({ offset: 3, advice });
    expect(refusedAt(`a: |\n  b${character}c\n`)).toEqual({ offset: 8, advice });
  });

  it("CR が続いて LF で終わるときは、余分な CR を挙げる", () => {
    expect(refusedAt("a: b\r\r\n")).toMatchObject({ offset: 4 });
  });

  it.each([
    ["キー", "!!str b: c"],
    ["引用符の付いたキー", '!a "b": c'],
    ["明示したキー", "? !a b"],
    ["値", "b: !!str c"],
    ["空の値", "b: !!null"],
    ["anchor の後の値", "b: &c !d e"],
    ["複数行の本文", "b: !c |\n    d"],
    ["並び", "b: !!seq [c]"],
    ["並びの要素", "b: [c, ! d]"],
    ["マッピング", "b: !override { c: d }"],
    ["宣言した短縮形の値", "b: !e!str c"],
    ["省かずに書いた値", "b: !<tag:yaml.org,2002:str> c"],
    ["中身の無い省かない形", "b: !<> c"],
    ["<<", "!!merge <<: { b: c }"],
    ["引用符の付いた <<", "!!str '<<': { b: c }"],
  ])("タグの付いた%sを、直し方を添えて挙げる", (_, tagged) => {
    const head = "%TAG !e! tag:yaml.org,2002:\n---\na:\n  - [d, { e: f }]\n  - |\n    g\n  - ";

    expect(refusedAt(`${head}${tagged}\n`)).toEqual({
      offset: head.length + tagged.indexOf("!"),
      advice: expect.stringMatching(/タグを外してください.*取り込みになります/),
    });
  });

  it.each([
    ["項目", "a: {?b: c}\n", 4],
    ["行の先頭の項目", "a: {\n  ?b: c\n}\n", 7],
    ["引用符の付いた項目", 'a: {b: c, ?"d": e}\n', 10],
    ["タグの付いた項目", "a: {b: c, ?!d e: f}\n", 10],
    ["値", "a: ?b\n", 3],
  ])("空白を続けない ? で始まる%sを、直し方を添えて挙げる", (_, source, offset) => {
    expect(refusedAt(source)).toEqual({
      offset,
      advice: expect.stringContaining("? の後に空白を入れ"),
    });
  });

  it.each([
    ["文書の根", "!!map\na: b\n", 0],
    ["2 つ目の文書", "a: b\n---\nc: !d e\n", 12],
    ["先頭に BOM のある本文", "\uFEFFa: !b c\n", 4],
  ])("%sのタグも挙げる", (_, source, offset) => {
    expect(refusedAt(source)).toMatchObject({ offset });
  });
});
