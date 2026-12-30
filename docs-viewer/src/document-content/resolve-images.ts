import type { Nodes, Root } from "hast";

/**
 * 画像の場所を読み込める場所へ直した、新しい木を作る。
 *
 * @remarks
 * 場所が決まらない画像は、代わりの文字に置き換える。
 *
 * @param root - sanitize 済みの木。書き換えない
 * @param imageOf - 画像を読み込む場所を決める関数
 * @returns 画像の場所を直した木
 */
export function resolveImages(root: Root, imageOf: (src: string) => string | null): Root {
  const resolved = structuredClone(root);

  /**
   * 節をたどり、画像を書き換える。
   *
   * @param node - たどる節
   */
  function visit(node: Nodes) {
    if (node.type === "element" && node.tagName === "img") {
      const { src, alt } = node.properties;
      const location = typeof src === "string" ? imageOf(src) : null;

      if (location === null) {
        node.tagName = "span";
        node.properties = {};
        node.children = [{ type: "text", value: String(alt) }];
      } else {
        node.properties.src = location;
      }
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  }

  visit(resolved);

  return resolved;
}
