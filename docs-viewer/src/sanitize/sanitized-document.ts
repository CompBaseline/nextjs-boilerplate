import type { Element, Nodes, Root } from "hast";
import { fromHtml } from "hast-util-from-html";
import { sanitize } from "hast-util-sanitize";

import { collectHeadingAnchors, isHeading } from "../document-anchor/document-anchor";
import { DOCUMENT_ANCHOR_SCHEMA, DOCUMENT_SANITIZE_SCHEMA } from "./document.definition";

/**
 * hast のノードを root ノードへ揃えます。
 *
 * @param node - ルートに揃える hast ノード。
 * @returns 入力がルートならそのまま返します。それ以外は入力を子に持つルート。
 */
export function toDocumentRoot(node: Nodes): Root {
  return node.type === "root" ? node : { type: "root", children: [node] };
}

const URL_PROPERTY_NAMES: ReadonlySet<string> = new Set(["href", "src"]);

/**
 * protocol-relative URL（`//host`）を属性から落とします。
 *
 * `hast-util-sanitize` の protocol 検査は `:` を含む値のスキームだけを見るため、`//host` は
 * 相対参照として素通りします。実体は外部ホストへの絶対 URL であり、`img` に残ると公開する
 * ドキュメントサイトから外部ホストへ要求が飛ぶため、sanitize の後段で落とします。
 *
 * @param node - 検査対象のノード。木を破壊的に書き換えます
 */
function dropProtocolRelativeUrls(node: Nodes): void {
  if (node.type === "element") {
    node.properties = Object.fromEntries(
      Object.entries(node.properties).filter(
        ([name, value]) =>
          !(URL_PROPERTY_NAMES.has(name) && typeof value === "string" && value.startsWith("//")),
      ),
    );
  }

  if ("children" in node) {
    for (const child of node.children) {
      dropProtocolRelativeUrls(child);
    }
  }
}

/**
 * 見出しを、文書の順に集める。
 *
 * @param node - 探す範囲の節
 * @returns 見出しの要素
 */
function headingsIn(node: Nodes): Element[] {
  const own = isHeading(node) ? [node] : [];

  return "children" in node ? [...own, ...node.children.flatMap(headingsIn)] : own;
}

/**
 * 見出しに、錨と、プログラムから focus できる印を付ける。
 *
 * @param root - sanitize 済みの木。その場で書き換える
 * @param anchors - 見出しの順に並べた錨
 */
function attachHeadingAnchors(root: Root, anchors: readonly (readonly string[])[]): void {
  for (const [index, heading] of headingsIn(root).entries()) {
    heading.properties = {
      ...heading.properties,
      dataAnchors: anchors
        .slice(index, index + 1)
        .flat()
        .join(" "),
      tabIndex: -1,
    };
  }
}

/**
 * sanitize 済みのドキュメント本文を表す Value Object です。
 *
 * @remarks
 * 本文の作成経路は [README](../../README.md#the-path-to-rendering-the-body) を参照。
 */
export class SanitizedDocument {
  /** サニタイズ済みのドキュメント本文の hast ルート。 */
  readonly root: Root;

  private constructor(root: Root) {
    this.root = root;
  }

  /**
   * HTML 文字列を parse して sanitize し、Value Object を構築します。
   *
   * @remarks
   * 入力は HTML 断片として扱います。サニタイズの方針は [README](../../README.md#the-path-to-rendering-the-body) を参照。
   *
   * @param html - サニタイズする HTML 断片。
   * @returns サニタイズした hast ルートを持つドキュメント本文。
   */
  static from(html: string): SanitizedDocument {
    const parsed = fromHtml(html, { fragment: true });
    const sanitized = toDocumentRoot(sanitize(parsed, DOCUMENT_SANITIZE_SCHEMA));

    dropProtocolRelativeUrls(sanitized);
    attachHeadingAnchors(
      sanitized,
      collectHeadingAnchors(sanitize(parsed, DOCUMENT_ANCHOR_SCHEMA)),
    );

    return new SanitizedDocument(sanitized);
  }
}
