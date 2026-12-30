import type { Element, Nodes, Root } from "hast";
import { describe, expect, it } from "vitest";
import { parseMarkdownDocument } from "./markdown-document";

function collectElements(node: Nodes): Element[] {
  const found: Element[] = [];

  const visit = (current: Nodes) => {
    if (current.type === "element") {
      found.push(current);
    }

    if ("children" in current) {
      for (const child of current.children) {
        visit(child);
      }
    }
  };

  visit(node);

  return found;
}

function tagNamesOf(root: Root): string[] {
  return collectElements(root).map((element) => element.tagName);
}

function firstElement(root: Root, tagName: string): Element | undefined {
  return collectElements(root).find((element) => element.tagName === tagName);
}

function textOf(node: Nodes): string {
  if (node.type === "text") {
    return node.value;
  }

  return "children" in node ? node.children.map(textOf).join("") : "";
}

describe("parseMarkdownDocument", () => {
  // ----- 正常系 -----
  it("見出しと段落を要素へ変換する", () => {
    const { root } = parseMarkdownDocument("## 節\n\n本文です。\n");

    expect(tagNamesOf(root)).toEqual(["h2", "p"]);
  });

  it("表を構造ごと変換する", () => {
    const { root } = parseMarkdownDocument("| 見出し |\n| --- |\n| 値 |\n");

    expect(tagNamesOf(root)).toContain("table");
    expect(tagNamesOf(root)).toContain("th");
    expect(tagNamesOf(root)).toContain("td");
  });

  it("コードフェンスの言語表記を残す", () => {
    const { root } = parseMarkdownDocument("```ts\nconst a = 1;\n```\n");

    expect(firstElement(root, "code")?.properties.className).toEqual(["language-ts"]);
  });

  it("文書の題を h1 として本文の先頭へ残す", () => {
    const { root } = parseMarkdownDocument("# 題\n\n## 節\n");

    expect(tagNamesOf(root)).toEqual(["h1", "h2"]);
  });

  it("空の Markdown を空の本文にする", () => {
    const { root } = parseMarkdownDocument("");

    expect(root.children).toEqual([]);
  });

  // ----- 先頭の設定 -----
  it.each([
    ["設定", "---\nkey: value\n---\n\n# 題\n"],
    ["コメントの入った設定", "---\nkey: value\n# 注記\n---\n# 題\n"],
    ["改行が CRLF の設定", "---\r\nkey: value\r\n---\r\n\r\n# 題\r\n"],
    ["BOM の後の設定", "\uFEFF---\nkey: value\n---\n# 題\n"],
  ])("先頭の%sを本文へ出さない", (_name, markdown) => {
    const { root } = parseMarkdownDocument(markdown);

    expect(tagNamesOf(root)).toEqual(["h1"]);
    expect(textOf(root).trim()).toBe("題");
  });

  it("先頭の設定だけを外し、本文の途中の同じ形は残す", () => {
    const { root } = parseMarkdownDocument("---\na: 1\n---\n\n本文\n\n---\n\nb: 2\n\n---\n");

    expect(tagNamesOf(root)).toEqual(["p", "hr", "p", "hr"]);
    expect(textOf(root)).toContain("b: 2");
  });

  it("設定の無い文書の区切り線は変えない", () => {
    const { root } = parseMarkdownDocument("---\n\n本文\n\n---\n\n続き\n");

    expect(tagNamesOf(root)).toEqual(["hr", "p", "hr", "p"]);
  });

  it("区切り線の次の行が見出しなら、設定と見なさずに残す", () => {
    const { root } = parseMarkdownDocument("---\n# 題\n\n本文\n\n---\n\n続き\n");

    expect(tagNamesOf(root)).toEqual(["hr", "h1", "p", "hr", "p"]);
  });

  it("閉じていない設定は、本文として残す", () => {
    const { root } = parseMarkdownDocument("---\nkey: value\n\n本文\n");

    expect(textOf(root)).toContain("key: value");
    expect(textOf(root)).toContain("本文");
  });

  // ----- 後ろの内容を文字にしてしまうタグ -----
  it.each(["title", "textarea", "xmp", "iframe", "noembed", "noframes", "plaintext"])(
    "閉じていない %s を文字として出し、後ろの見出しを残す",
    (name) => {
      const { root } = parseMarkdownDocument(`本文 <${name}> の例\n\n## 後の節\n`);

      expect(tagNamesOf(root)).toEqual(["p", "h2"]);
      expect(textOf(root)).toContain(`<${name}>`);
    },
  );

  it.each([
    ["属性の在る開き", '<iframe src="https://example.com/"></iframe>'],
    ["大文字の綴り", "<TITLE>題</Title>"],
    ["入れ子", "<xmp><title>題</title></xmp>"],
    ["閉じだけ", "題</textarea>"],
    ["自分で閉じる綴り", "<plaintext/>題"],
    ["名前の後ろで改行する綴り", '<textarea\nname="a">題</textarea>'],
  ])("%s も文字として出す", (_name, html) => {
    const { root } = parseMarkdownDocument(`前 ${html} 後\n\n## 節\n`);

    expect(tagNamesOf(root)).toEqual(["p", "h2"]);
    expect(textOf(root)).toContain(html);
  });

  it("文字にしたタグの中に在ったものも、許した範囲までしか通さない", () => {
    const { root } = parseMarkdownDocument(
      '<title><img src="a.png" alt="図" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">link</a></title>\n',
    );

    expect(tagNamesOf(root)).toEqual(["img", "a"]);
    expect(firstElement(root, "img")?.properties).toEqual({ src: "a.png", alt: "図" });
    expect(firstElement(root, "a")?.properties).toEqual({});
    expect(textOf(root)).not.toContain("alert(2)");
  });

  it("名前の一部が同じだけのタグは、これまでどおりタグだけを落とす", () => {
    const { root } = parseMarkdownDocument("前 <titles>題</titles> 後\n");

    expect(textOf(root).trim()).toBe("前 題 後");
  });

  it("コードに書いたタグの綴りは、そのまま出す", () => {
    const { root } = parseMarkdownDocument("`<title>`\n");

    expect(textOf(root).trim()).toBe("<title>");
  });

  // ----- 異常系 -----
  it("script と style は、閉じていなくても中身ごと落とす", () => {
    const script = parseMarkdownDocument("本文\n\n<script>alert(1)\n").root;
    const style = parseMarkdownDocument("本文\n\n<STYLE>p { color: red }\n").root;

    expect(textOf(script).trim()).toBe("本文");
    expect(textOf(style).trim()).toBe("本文");
  });

  it("Markdown 内に直接書かれた script を落とす", () => {
    const { root } = parseMarkdownDocument("本文\n\n<script>alert(1)</script>\n");

    expect(tagNamesOf(root)).not.toContain("script");
  });
});
