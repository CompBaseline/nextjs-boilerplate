import type { Element, Nodes } from "hast";

const HEADING = /^h[1-6]$/;

/** 錨として使える `id`。空白の入った値は、1 つの錨として指せない。 */
const EXPLICIT_ID = /^\S+$/;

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
 * 前に使った錨と重ならないよう、番号を付ける。
 *
 * @param base - 番号を付ける前の錨
 * @param seen - 使った錨と、そこから付けた番号の最大。書き換える
 * @returns 重ならない錨
 */
function numbered(base: string, seen: Map<string, number>): string {
  let anchor = base;
  let count = seen.get(base) ?? 0;

  while (seen.has(anchor)) {
    count += 1;
    anchor = `${base}-${count}`;
  }

  seen.set(base, count);
  seen.set(anchor, seen.get(anchor) ?? 0);

  return anchor;
}

/**
 * 見出しごとに、その見出しを指せる錨を集める。
 *
 * @remarks
 * 文書が `<a id>` で書いた錨は、それを囲む見出しに付ける。見出しの外なら、次に現れる見出しに付ける。
 *
 * 本文として表示する木は `id` を持たないので、`id` を残した木を渡す。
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
   * @param enclosing - 節を囲む一番近い見出しの錨。見出しの外なら `null`
   */
  function visit(node: Nodes, enclosing: string[] | null) {
    if (
      node.type === "element" &&
      node.tagName === "a" &&
      EXPLICIT_ID.test(String(node.properties.id ?? ""))
    ) {
      (enclosing ?? pending).push(String(node.properties.id).toLowerCase());
    }

    let owner = enclosing;

    if (isHeading(node)) {
      owner = [numbered(anchorOf(textOf(node)), seen), ...pending];
      headings.push(owner);
      pending = [];
    }

    if ("children" in node) {
      for (const child of node.children) {
        visit(child, owner);
      }
    }
  }

  visit(root, null);

  return headings;
}
