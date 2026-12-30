import { marked } from "marked";

import { SanitizedDocument } from "../sanitize/sanitized-document";

/** 文書の先頭の設定の始まり。区切りの線で始まる本文と取り違えないよう、次の行が設定の形かも見る。 */
const FRONTMATTER_START = /^\uFEFF?---\r?\n(?:#|[\w-]+:)/;

const FRONTMATTER_END = /\n---\r?(?:\n|$)/;

/** 後ろの内容を文字として飲み込むタグの `<`。 */
const SWALLOWING_TAG =
  /<(?=\/?(?:title|textarea|xmp|iframe|noembed|noframes|plaintext)(?:[\s/>]|$))/gi;

/**
 * 文書の先頭の設定を外す。
 *
 * @param markdown - Markdown 本文
 * @returns 設定を外した本文。設定が無ければ、渡した値のまま
 */
function withoutFrontmatter(markdown: string): string {
  const end = FRONTMATTER_START.test(markdown) ? FRONTMATTER_END.exec(markdown) : null;

  return end === null ? markdown : markdown.slice(end.index + end[0].length);
}

/**
 * Markdown を表示できる形へ変換します。
 *
 * @remarks
 * 変換結果は常にサニタイズします。理由は [README](../../README.md#the-path-to-rendering-the-body) を参照。
 *
 * @param markdown - 表示する Markdown 本文。
 * @returns サニタイズしたドキュメント本文。
 */
export function parseMarkdownDocument(markdown: string): SanitizedDocument {
  const html = marked.parse(withoutFrontmatter(markdown), { async: false });

  return SanitizedDocument.from(html.replace(SWALLOWING_TAG, "&lt;"));
}
