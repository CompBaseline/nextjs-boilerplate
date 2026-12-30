import {
  type DocsJson,
  isDocument,
  type PortalItem,
  type PortalRepository,
} from "../docs-json/docs-json";

/**
 * 文書の中のリンクの行き先。
 *
 * @remarks
 * 種類ごとの動きは README を参照。`document` と `heading` の `href` は、修飾キーを押しながら開いたときの行き先。
 */
export type DocumentLink =
  | { kind: "document"; item: PortalItem; fragment: string; href: string }
  | { kind: "heading"; fragment: string; href: string }
  | { kind: "page"; href: string }
  | { kind: "external"; href: string }
  | { kind: "unavailable" };

/** 文書の中のリンクと画像の行き先を引く関数の組。 */
export type DocumentLinks = {
  /**
   * リンクの行き先を決める。
   *
   * @param source - リンクが書かれた文書の、リポジトリでのパス
   * @param href - 文書に書かれたままの行き先
   * @returns 行き先。決まらなければ `unavailable`
   */
  linkOf: (source: string | undefined, href: string) => DocumentLink;
  /**
   * 画像を読み込む場所を決める。
   *
   * @param source - 画像が書かれた文書の、リポジトリでのパス
   * @param src - 文書に書かれたままの場所
   * @returns 読み込む場所。決まらなければ `null`
   */
  imageOf: (source: string | undefined, src: string) => string | null;
};

/** リポジトリの中の場所。`path` は先頭の `/` を持たず、最上位は空文字になる。 */
type RepositoryPath = { path: string; query: string; fragment: string; isDirectory: boolean };

const WEB_PAGE = /^https?:\/\/[^/?#\\:@]/i;

const MAIL = /^mailto:/i;

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/** 配信する木に、同じ並びで置かれるフォルダ。中の画像は、配信する木から読み込める。 */
const SITE_SOURCE = "docs/";

/**
 * URL の中の表記を、元の文字へ戻す。
 *
 * @param value - URL の一部
 * @returns 元の文字。正しい表記でなければ、渡した値のまま
 */
function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 最初に現れた区切りの手前で、2 つに分ける。
 *
 * @param value - 分ける文字列
 * @param separator - 区切り
 * @returns 手前と、区切りから後ろ。区切りが無ければ、後ろは空文字
 */
function splitAt(value: string, separator: string): [string, string] {
  const index = value.indexOf(separator);

  return index === -1 ? [value, ""] : [value.slice(0, index), value.slice(index)];
}

/**
 * 文書から見た相対の参照を、リポジトリの中の場所へ直す。
 *
 * @param source - 参照が書かれた文書のパス
 * @param reference - 文書に書かれた参照
 * @returns リポジトリの中の場所。リポジトリの外へ出るなら `null`
 */
function resolvePath(source: string, reference: string): RepositoryPath | null {
  const [beforeFragment, fragment] = splitAt(reference, "#");
  const [relative, query] = splitAt(beforeFragment, "?");
  const rest = { query, fragment: decode(fragment.slice(1)) };

  if (relative === "") {
    return { path: source, isDirectory: false, ...rest };
  }

  const names = relative.split("/").map(decode);
  const segments = relative.startsWith("/") ? [] : source.split("/").slice(0, -1);

  // 解いた後に区切りが現れる名前は、下の `..` の判定を通り抜けてリポジトリの外を指せる。
  if (names.some((name) => name.includes("/"))) {
    return null;
  }

  for (const segment of names) {
    if (segment === "..") {
      if (segments.pop() === undefined) {
        return null;
      }
    } else if (segment !== "" && segment !== ".") {
      segments.push(segment);
    }
  }

  return {
    path: segments.join("/"),
    isDirectory: segments.length === 0 || ["", ".", ".."].includes(String(names.at(-1))),
    ...rest,
  };
}

/**
 * パスを、区切りの `/` を残して URL の表記へ直す。
 *
 * @param path - リポジトリの中のパス
 * @returns URL に入れられる表記
 */
function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * リポジトリの場所を、GitHub で開く URL へ直す。
 *
 * @param repository - 開く先のリポジトリ
 * @param view - 開き方。`blob` はファイル、`tree` はフォルダ、`raw` は中身そのもの
 * @param path - リポジトリの中のパス
 * @returns GitHub の URL
 */
function repositoryUrl(
  { url, ref }: PortalRepository,
  view: "blob" | "raw" | "tree",
  path: string,
): string {
  return [url, view, encodePath(ref), ...(path === "" ? [] : [encodePath(path)])].join("/");
}

/**
 * パスの後ろに付ける `?` と `#` を組み直す。
 *
 * @param target - リポジトリの中の場所
 * @returns `?` と `#` から後ろ。どちらも無ければ空文字
 */
function suffixOf({ query, fragment }: RepositoryPath): string {
  const hash = fragment === "" ? "" : `#${encodeURIComponent(fragment)}`;

  return `${query}${hash}`;
}

/**
 * フォルダを指すリンクで開く README の候補を、優先する順に並べる。
 *
 * @param directory - フォルダのパス
 * @param source - リンクが書かれた文書のパス。日本語の文書なら、日本語の README を先にする
 * @returns README のパス
 */
function readmesOf(directory: string, source: string): string[] {
  const readme = directory === "" ? "README" : `${directory}/README`;

  return source.endsWith(".ja.md") ? [`${readme}.ja.md`, `${readme}.md`] : [`${readme}.md`];
}

/**
 * 文書の中のリンクと画像の行き先を決める関数を作る。
 *
 * @param docs - 読み取った `docs.json`
 * @returns 行き先を引く関数の組
 */
export function createDocumentLinks({
  groups,
  referenceLinks,
  repository,
}: DocsJson): DocumentLinks {
  const items = new Map<string, PortalItem>(
    [
      ...referenceLinks.map(({ title, path, source }) => ({
        name: title,
        path,
        source,
        lang: "all" as const,
      })),
      ...groups
        .flatMap((group) => group.sections)
        .flatMap((section) => [
          ...section.items,
          ...(section.subgroups ?? []).flatMap((subgroup) => subgroup.items),
        ]),
    ].flatMap((item) => (item.source === undefined ? [] : [[item.source, item] as const])),
  );

  /**
   * パスが指す項目を探す。フォルダなら、その README を探す。
   *
   * @param path - リポジトリの中のパス
   * @param source - リンクが書かれた文書のパス
   * @returns 見つかった項目
   */
  function itemAt(path: string, source: string): PortalItem | undefined {
    return [path, ...readmesOf(path, source)].map((key) => items.get(key)).find(Boolean);
  }

  /**
   * リンクの行き先を決める。文書を画面の中で開けるときは、GitHub の URL も一緒に返す。
   *
   * @param source - リンクが書かれた文書のパス
   * @param href - 文書に書かれたままの行き先
   * @returns 行き先。決まらなければ `unavailable`
   */
  function linkOf(source: string | undefined, href: string): DocumentLink {
    if (WEB_PAGE.test(href)) {
      return { kind: "page", href };
    }

    if (MAIL.test(href)) {
      return { kind: "external", href };
    }

    const target = source === undefined || SCHEME.test(href) ? null : resolvePath(source, href);

    if (source === undefined || target === null) {
      return { kind: "unavailable" };
    }

    const { path, fragment, isDirectory } = target;
    const item = itemAt(path, source);
    const suffix = suffixOf(target);
    const view = isDirectory && !item ? "tree" : "blob";
    const upstream = repository
      ? `${repositoryUrl(repository, view, item?.source ?? path)}${suffix}`
      : null;

    if (item && !isDocument(item)) {
      return { kind: "page", href: `${item.path}${suffix}` };
    }

    if (item) {
      const link = { fragment, href: upstream ?? item.path };

      return item.source === source
        ? { kind: "heading", ...link }
        : { kind: "document", item, ...link };
    }

    return upstream === null ? { kind: "unavailable" } : { kind: "page", href: upstream };
  }

  /**
   * 画像を読み込む場所を決める。サイトに置いた画像は、サイトの中から読む。
   *
   * @param source - 画像が書かれた文書のパス
   * @param src - 文書に書かれたままの場所
   * @returns 読み込む場所。決まらなければ `null`
   */
  function imageOf(source: string | undefined, src: string): string | null {
    if (WEB_PAGE.test(src)) {
      return src;
    }

    const target = source === undefined || SCHEME.test(src) ? null : resolvePath(source, src);

    if (target === null) {
      return null;
    }

    const suffix = suffixOf(target);

    if (target.path.startsWith(SITE_SOURCE)) {
      return `../${encodePath(target.path.slice(SITE_SOURCE.length))}${suffix}`;
    }

    return repository ? `${repositoryUrl(repository, "raw", target.path)}${suffix}` : null;
  }

  return { linkOf, imageOf };
}
