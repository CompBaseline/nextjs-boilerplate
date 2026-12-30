import type { Element } from "hast";
import { fromHtml } from "hast-util-from-html";
import { describe, expect, it } from "vitest";

import { collectHeadingAnchors, isHeading } from "./document-anchor";

function anchorsOf(html: string): string[][] {
  return collectHeadingAnchors(fromHtml(html, { fragment: true }));
}

function elementOf(tagName: string): Element {
  return { type: "element", tagName, properties: {}, children: [] };
}

describe("isHeading", () => {
  // ----- 正常系 -----
  it("h1 から h6 だけを見出しと見なす", () => {
    expect(["h1", "h6", "h7", "hr", "p"].filter((name) => isHeading(elementOf(name)))).toEqual([
      "h1",
      "h6",
    ]);
    expect(isHeading({ type: "text", value: "h1" })).toBe(false);
  });
});

describe("collectHeadingAnchors", () => {
  // ----- 正常系 -----
  it("見出しの並びのまま、見出しごとの錨を返す", () => {
    expect(anchorsOf("<h1>Get Started</h1><blockquote><h3>節の題</h3></blockquote>")).toEqual([
      ["get-started"],
      ["節の題"],
    ]);
  });

  it("描かれる文字から組み、記号は落とす", () => {
    expect(anchorsOf("<h2><code>&lt;purpose&gt;.ts</code> と <em>A_B</em>（注）</h2>")).toEqual([
      ["purposets-と-a_b注"],
    ]);
  });

  it("同じ見出しの 2 つ目以降に連番を付ける", () => {
    expect(anchorsOf("<h2>節</h2><h3>節</h3><h2>節</h2>")).toEqual([["節"], ["節-1"], ["節-2"]]);
  });

  it("連番が別の見出しの綴りと重なるときは、次の番号へ進む", () => {
    expect(anchorsOf("<h2>A</h2><h2>A</h2><h2>A-1</h2><h2>A</h2>")).toEqual([
      ["a"],
      ["a-1"],
      ["a-1-1"],
      ["a-2"],
    ]);
    expect(anchorsOf("<h2>A</h2><h2>A-1</h2><h2>A</h2>")).toEqual([["a"], ["a-1"], ["a-2"]]);
  });

  it("入れ子の見出しは、外側を先に数える", () => {
    expect(anchorsOf("<h2>外<span><h3>内</h3></span></h2>")).toEqual([["外内"], ["内"]]);
  });

  it("入れ子の見出しの明示の錨は、囲む一番近い見出しへ添える", () => {
    expect(
      anchorsOf('<h2>外<span><a id="outer"></a><h3><a id="inner"></a>内</h3></span></h2>'),
    ).toEqual([
      ["外内", "outer"],
      ["内", "inner"],
    ]);
  });

  it("明示の錨を、すぐ後ろの見出しへ小文字で添える", () => {
    expect(anchorsOf('<p><a id="A"></a><a id="b"></a></p><h2>節</h2><h2>次</h2>')).toEqual([
      ["節", "a", "b"],
      ["次"],
    ]);
  });

  it("見出しの中の明示の錨は、その見出しへ添える", () => {
    expect(anchorsOf('<h2><a id="here"></a>節</h2><h2>次</h2>')).toEqual([["節", "here"], ["次"]]);
  });

  // ----- 錨にならないもの -----
  it("見出しの中のコメントは、綴りに入れない", () => {
    expect(anchorsOf("<h2>前<!-- 注記 -->後</h2>")).toEqual([["前後"]]);
  });

  it("空白の入った id は、錨にしない", () => {
    expect(anchorsOf('<a id="one two"></a><h2>節</h2>')).toEqual([["節"]]);
  });

  it("コメントと、id を持たない link と、後ろに見出しの無い錨は数えない", () => {
    expect(anchorsOf('<!-- x --><a href="#a">a</a><h2>節</h2><a id="last"></a>')).toEqual([["節"]]);
  });
});
