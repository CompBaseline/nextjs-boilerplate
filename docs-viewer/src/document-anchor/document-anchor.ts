import type { Element, Nodes } from "hast";

const HEADING = /^h[1-6]$/;

/**
 * 節が見出しの要素かを判定する。
 *
 * @param node - 木の節
 * @returns `h1` から `h6` のどれかなら `true`
 */
export function isHeading(node: Nodes): node is Element {
  return node.type === "element" && HEADING.test(node.tagName);
}

/**
 * 節の中の文字を、書かれた順につなぐ。
 *
 * @param node - 木の節
 * @returns つないだ文字
 */
function textOf(node: Nodes): string {
  if (node.type === "text") {
    return node.value;
  }

  return "children" in node ? node.children.map(textOf).join("") : "";
}

/**
 * 見出しの文字を、GitHub と同じ規則で錨の綴りへ直す。
 *
 * @param heading - 見出しの文字
 * @returns 番号を付ける前の錨
 */
function anchorOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replaceAll(" ", "-");
}

/**
 * 見出しごとに、その見出しを指せる錨を集める。
 *
 * @remarks
 * 文書が `<a id>` で書いた錨は、次に現れる見出しか、それを囲む見出しに付ける。
 *
 * sanitize を通す前の木を渡す。sanitize は `id` を落とすため、通した後では `<a id>` を拾えない。
 *
 * @param root - 文書の木
 * @returns 見出しの順に並べた錨。それぞれの先頭が、見出しの文字から作った錨
 */
export function collectHeadingAnchors(root: Nodes): string[][] {
  const headings: string[][] = [];
  const seen = new Map<string, number>();
  let pending: string[] = [];

  /**
   * 節を文書の順にたどり、錨を集める。
   *
   * @param node - たどる節
   */
  function visit(node: Nodes) {
    if (node.type === "element" && node.tagName === "a" && typeof node.properties.id === "string") {
      pending.push(node.properties.id.toLowerCase());
    }

    if (isHeading(node)) {
      const base = anchorOf(textOf(node));
      const count = seen.get(base) ?? 0;

      seen.set(base, count + 1);
      node.children.forEach(visit);
      headings.push([count === 0 ? base : `${base}-${count}`, ...pending]);
      pending = [];
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  }

  visit(root);

  return headings;
}
