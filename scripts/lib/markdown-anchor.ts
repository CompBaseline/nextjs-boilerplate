/**
 * Markdown の見出しから、GitHub と同じアンカーを組む。
 *
 * @remarks
 * ここが追いかけているのは**外部仕様**です。GitHub の slug 規則が変われば直すのはここだけで、
 * リンクをどう拾うか（[doc-links](doc-links.ts)）とは別の理由で動きます。
 */

/** コードフェンスの開閉。 */
const FENCE = /^\s*(```|~~~)/;

/** ATX 見出し。 */
const HEADING = /^#{1,6}[ \t]+(.*)/;

/** 見出しの末尾に付く閉じハッシュ。見出しの一部ではない。手前の空白は `trimEnd` が落とす。 */
const CLOSING_HASHES = /[ \t]#+$/;

/** 文書の先頭の設定の始まり。区切りの線で始まる本文と取り違えないよう、次の行が設定の形かも見る。 */
const FRONTMATTER_START = /^---\r?\n[\w-]+:/;

const FRONTMATTER_END = /\n---\r?(?:\n|$)/;

/** HTML のタグ。ASCII でない文字を含むものは、`<機能名>` のような、タグではない文字として残す。 */
const TAG = /<(?:![^<>]*|[\x20-\x3b=\x3f-\x7e]+)>/g;

/** コードの囲み。中の記号は、タグやリンクとして読まない。 */
const CODE_SPAN = /(`+)([^`]+)\1/g;

/**
 * 文書が自分で綴りを決めた錨。
 *
 * @remarks
 * GitHub は `id` を `user-content-` 付きで描き、断片の解決も同じ規則で行うため、指す側は接頭辞を
 * 書きません。ここもそれに合わせて綴りをそのまま採ります。
 *
 * 見出しの slug ではなく明示の錨を正とする判断は、[scripts](../README.md#related-adrs)が持ちます。
 */
const EXPLICIT_ANCHOR = /(?<=<a\s[^<>]*\bid=")[^"\s]+(?=")/gi;

/**
 * 見出しを GitHub と同じ規則でアンカーへ変換する。
 *
 * @remarks
 * 小文字化し、英数字・空白・ハイフン・アンダースコア以外を落とし、空白をハイフンにします。
 * 日本語の見出しはそのまま残るため、`#storybook-の表示規約` のような形になります。
 *
 * インラインの装飾（コードスパン・強調・リンク）は、GitHub が描画してから slug 化するのに
 * 合わせて先に外します。
 *
 * @param heading - 見出しの本文（`#` を除いた部分）
 * @returns GitHub が付けるのと同じアンカー
 */
export function toAnchor(heading: string): string {
  return withoutTags(
    heading
      .trim()
      .replace(CODE_SPAN, (_span, _ticks, code: string) => code.replace(/[<>[\]()]/g, "")),
  )
    .replace(/\[([^\]]*)\]\([^()]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Markdown が持つアンカーを集める。
 *
 * @remarks
 * 同じ見出しが 2 度目以降に現れたときは `-1` / `-2` が付きます。
 *
 * コードフェンスの中の `#` は見出しではありません。外さないと、例示した見出しがアンカーとして
 * 数えられ、実在しない節への参照が通ります。明示の錨も同じ理由でフェンスの外だけを見ます。
 *
 * @param markdown - 文書の本文
 * @returns 文書が持つアンカーの集合（小文字）
 */
export function collectAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let inFence = false;

  // BOM は 1 行目の見出しの手前に付く。剥がさないと `^#` に当たらず、実在する節への参照が
  // 「見出しが無い」として報告される。
  for (const line of withoutFrontmatter(markdown.replace(/^\uFEFF/, "")).split("\n")) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) continue;

    for (const [id] of line.replace(CODE_SPAN, "").matchAll(EXPLICIT_ANCHOR))
      anchors.add(id.toLowerCase());

    const heading = HEADING.exec(line)?.[1];

    if (heading === undefined) continue;

    anchors.add(numbered(toAnchor(heading.trimEnd().replace(CLOSING_HASHES, "")), seen));
  }

  return anchors;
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
 * 指し先の Markdown がそのアンカーを持つか。
 *
 * @remarks
 * `#` の後ろは URL エンコードされていることがあります。**解けない文字列は解こうとせず、その
 * ままの綴りで見ます。** 解けないことを例外で伝えると、リンク 1 本の書き損じで走査そのものが
 * 止まり、同じ実行の他の指摘が一つも出なくなります。
 *
 * @param markdown - 指し先の文書の本文
 * @param fragment - リンクの `#` より後ろ
 * @returns アンカーを持てば true
 */
export function hasAnchor(markdown: string, fragment: string): boolean {
  return collectAnchors(markdown).has(decodeFragment(fragment).toLowerCase());
}

/**
 * 断片の URL エンコードを解く。解けなければ受け取った綴りのまま返す。
 *
 * @param fragment - リンクの `#` より後ろ
 * @returns 解いた断片
 */
function decodeFragment(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/**
 * タグの記法を落とす。
 *
 * @remarks
 * 1 度で終えません。`<<em>>` のように入れ子・壊れた形で書かれると、1 度剥がした跡がもう一度
 * タグの形になります。残ると `em` のような綴りがアンカーへ紛れ込み、GitHub の付ける値と
 * 食い違います。
 *
 * @param heading - 見出しの本文
 * @returns タグの記法を落とした本文
 */
function withoutTags(heading: string): string {
  let current = heading;
  let previous = "";

  while (current !== previous) {
    previous = current;
    current = current.replace(TAG, "");
  }

  return current;
}
