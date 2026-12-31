import { describe, expect, it } from "vitest";

import { collectAnchors, hasAnchor, toAnchor } from "./markdown-anchor";

describe("toAnchor", () => {
  // ----- 正常系 -----
  it("小文字にし、空白をハイフンにする", () => {
    expect(toAnchor("Storybook の表示規約")).toBe("storybook-の表示規約");
  });

  it("記号を落とす", () => {
    expect(toAnchor("`cn()` の使い方")).toBe("cn-の使い方");
  });

  it("インラインリンクは表示文字だけを残す", () => {
    expect(toAnchor("[0021](../adr/0021.md) の分担")).toBe("0021-の分担");
  });

  it("HTML タグを落とす", () => {
    expect(toAnchor("<em>強調</em>した見出し")).toBe("強調した見出し");
  });

  it("コードの中の山括弧と角括弧は、中の文字を残す", () => {
    expect(toAnchor("`<purpose>.schema.ts` と `[id](x)`")).toBe("purposeschemats-と-idx");
  });

  it("コードを含むリンクは、コードの文字だけを残す", () => {
    expect(toAnchor("[`cn`](cn.ts) の規約")).toBe("cn-の規約");
  });

  it("タグの形をしていても、名前の後ろが日本語なら文字として残す", () => {
    expect(toAnchor("<feature 名>")).toBe("feature-名");
  });

  it("見出しの中のコメントを落とす", () => {
    expect(toAnchor("節<!-- 注記 -->")).toBe("節");
  });

  // ----- 異常系 -----
  it("記号だけの見出しは空文字になる", () => {
    expect(toAnchor("!!!")).toBe("");
  });
});

describe("collectAnchors", () => {
  // ----- 正常系 -----
  it("見出しの段を問わず集める", () => {
    expect(collectAnchors("# 表題\n\n### 小見出し\n")).toEqual(new Set(["表題", "小見出し"]));
  });

  it("同じ見出しの 2 つ目以降に連番を付ける", () => {
    expect(collectAnchors("## 置き場\n\n## 置き場\n\n## 置き場\n")).toEqual(
      new Set(["置き場", "置き場-1", "置き場-2"]),
    );
  });

  it("末尾の閉じハッシュは見出しの一部として数えない", () => {
    expect(collectAnchors("## 表題 ##\n")).toEqual(new Set(["表題"]));
  });

  it("文書が自分で綴りを決めた錨を、見出しと並べて集める", () => {
    expect(collectAnchors('<a id="layers"></a>\n\n## 層境界と依存\n')).toEqual(
      new Set(["layers", "層境界と依存"]),
    );
  });

  it("錨の綴りを小文字へ揃える", () => {
    expect(collectAnchors('<a id="Layers"></a>\n')).toEqual(new Set(["layers"]));
  });

  it("同じ行に錨が 2 つあっても両方集める", () => {
    expect(collectAnchors('<a id="a"></a><a id="b"></a>\n')).toEqual(new Set(["a", "b"]));
  });

  it("先頭の設定の中の `#` は見出しではない", () => {
    expect(collectAnchors("---\nkey: value\n# 注記\n---\n# 表題\n")).toEqual(new Set(["表題"]));
  });

  it("区切り線の次の行が見出しなら、設定と見なさずに読む", () => {
    expect(collectAnchors("---\n# 表題\n\n---\n")).toEqual(new Set(["表題"]));
  });

  it("連番が別の見出しの綴りと重なるときは、次の番号へ進む", () => {
    expect(collectAnchors("## A\n## A\n## A-1\n")).toEqual(new Set(["a", "a-1", "a-1-1"]));
  });

  it("空白の入った id は、錨にしない", () => {
    expect(collectAnchors('<a id="one two"></a>\n')).toEqual(new Set());
  });

  it("閉じていない設定の後ろも読む", () => {
    expect(collectAnchors("---\nkey: value\n# 表題\n")).toEqual(new Set(["表題"]));
  });

  // ----- 異常系 -----
  it("文中のコードに書いた錨は、例示であって錨ではない", () => {
    expect(collectAnchors('`<a id="layers"></a>` と書く\n')).toEqual(new Set());
  });

  it("コードフェンスの中の `#` は見出しではない", () => {
    expect(collectAnchors("# 表題\n\n```md\n## 例の節\n```\n")).toEqual(new Set(["表題"]));
  });

  it("コードフェンスの中の錨は、例示であって錨ではない", () => {
    expect(collectAnchors('# 表題\n\n```md\n<a id="例の錨"></a>\n```\n')).toEqual(
      new Set(["表題"]),
    );
  });

  it("`id` を持たない `a` は錨にならない", () => {
    expect(collectAnchors('<a name="layers"></a>\n')).toEqual(new Set());
  });

  it("先頭に BOM があっても 1 行目の見出しを拾う", () => {
    expect(collectAnchors("\uFEFF# 表題\n")).toEqual(new Set(["表題"]));
  });

  it("見出しでない行は数えない", () => {
    expect(collectAnchors("本文\n#見出しに見えるが空白が無い\n")).toEqual(new Set());
  });
});

describe("hasAnchor", () => {
  // ----- 正常系 -----
  it("持っている見出しを引く", () => {
    expect(hasAnchor("## 置き場\n", "置き場")).toBe(true);
  });

  it("URL エンコードされた綴りも解く", () => {
    expect(hasAnchor("## 置き場\n", encodeURIComponent("置き場"))).toBe(true);
  });

  // ----- 異常系 -----
  it("持っていない見出しは false", () => {
    expect(hasAnchor("## 置き場\n", "無い節")).toBe(false);
  });

  it("解けないエスケープでも例外にせず、判定を返す", () => {
    expect(hasAnchor("## 置き場\n", "%")).toBe(false);
    expect(hasAnchor("## 置き場\n", "%zz")).toBe(false);
  });
});
