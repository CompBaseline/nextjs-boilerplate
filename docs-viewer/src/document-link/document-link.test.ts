import { describe, expect, it } from "vitest";

import type { DocsJson, PortalItem } from "../docs-json/docs-json";
import { createDocumentLinks } from "./document-link";

function itemOf(source: string, path: string): PortalItem {
  return { name: source, source, path, lang: "en" };
}

const decision = itemOf("docs/adr/0001-first.md", "../adr/0001-first.md");
const index = itemOf("docs/adr/README.md", "../adr/README.md");
const mirroredIndex = itemOf("docs/adr/README.ja.md", "../adr/README.ja.md");
const guide = itemOf("src/app/README.md", "./guides/app.md");
const page = itemOf("docs/openapi/index.html", "../openapi/index.html");
const root = itemOf("README.md", "./guides/root.md");

const docs: DocsJson = {
  title: "Docs",
  subtitle: "",
  groups: [
    {
      title: "Architecture",
      slug: "architecture",
      sections: [
        {
          id: "adr",
          slug: "adr",
          title: "ADR",
          items: [
            decision,
            index,
            mirroredIndex,
            guide,
            page,
            root,
            { name: "No source", path: "./guides/unknown.md", lang: "en" },
          ],
        },
      ],
    },
  ],
  referenceLinks: [],
  repository: { url: "https://github.com/owner/name", ref: "0123abc" },
};

const links = createDocumentLinks(docs);
const linksWithoutRepository = createDocumentLinks({ ...docs, repository: undefined });

describe("createDocumentLinks", () => {
  // ----- ポータルに在る文書 -----
  it("隣の文書へのリンクを、ポータルの項目へ引き当てる", () => {
    expect(links.linkOf("docs/adr/README.md", "0001-first.md")).toEqual({
      kind: "document",
      item: decision,
      fragment: "",
      href: "https://github.com/owner/name/blob/0123abc/docs/adr/0001-first.md",
    });
  });

  it("複製された README のリンクを、元の置き場所から解決する", () => {
    expect(links.linkOf("src/app/README.md", "../../docs/adr/0001-first.md")).toMatchObject({
      kind: "document",
      item: decision,
    });
  });

  it("見出しつきのリンクは、見出しを解いた綴りで持つ", () => {
    expect(links.linkOf("docs/adr/README.md", "0001-first.md#%E7%AF%80")).toEqual({
      kind: "document",
      item: decision,
      fragment: "節",
      href: "https://github.com/owner/name/blob/0123abc/docs/adr/0001-first.md#%E7%AF%80",
    });
  });

  it.each(["../../docs/adr/", "../../docs/adr", "/docs/adr/"])(
    "フォルダへのリンク %s は、その README を開く",
    (href) => {
      expect(links.linkOf("src/app/README.md", href)).toEqual({
        kind: "document",
        item: index,
        fragment: "",
        href: "https://github.com/owner/name/blob/0123abc/docs/adr/README.md",
      });
    },
  );

  it("日本語の文書からフォルダへ移るときは、日本語の README を開く", () => {
    expect(links.linkOf("docs/adr/0001-first.ja.md", "./")).toMatchObject({ item: mirroredIndex });
  });

  it("リポジトリの根へのリンクは、根の README を開く", () => {
    expect(links.linkOf("docs/adr/README.md", "../../")).toMatchObject({ item: root });
  });

  it("リポジトリの URL が無ければ、配信している文書を href にする", () => {
    expect(linksWithoutRepository.linkOf("docs/adr/README.md", "0001-first.md")).toEqual({
      kind: "document",
      item: decision,
      fragment: "",
      href: "../adr/0001-first.md",
    });
  });

  // ----- 頁内の見出し -----
  it.each(["#status", "README.md#status"])("同じ文書の見出し %s は、頁内の移動にする", (href) => {
    expect(links.linkOf("docs/adr/README.md", href)).toEqual({
      kind: "heading",
      fragment: "status",
      href: "https://github.com/owner/name/blob/0123abc/docs/adr/README.md#status",
    });
  });

  it("解けないエスケープを含む見出しは、書かれた綴りのまま持つ", () => {
    expect(links.linkOf("docs/adr/README.md", "#100%")).toMatchObject({ fragment: "100%" });
  });

  // ----- 別のページ -----
  it("ポータルに在る生成 HTML は、配信しているページを指す", () => {
    expect(links.linkOf("docs/adr/README.md", "../openapi/index.html#users")).toEqual({
      kind: "page",
      href: "../openapi/index.html#users",
    });
  });

  it("ポータルに無いファイルは、リポジトリのファイルを指す", () => {
    expect(links.linkOf("docs/adr/README.md", "../../src/[id]/page.tsx?plain=1#L3")).toEqual({
      kind: "page",
      href: "https://github.com/owner/name/blob/0123abc/src/%5Bid%5D/page.tsx?plain=1#L3",
    });
  });

  it("README がポータルに無いフォルダは、リポジトリのフォルダを指す", () => {
    expect(links.linkOf("docs/adr/README.md", "../../src/config/")).toEqual({
      kind: "page",
      href: "https://github.com/owner/name/tree/0123abc/src/config",
    });
  });

  it("根の README がポータルに無ければ、リポジトリの根を指す", () => {
    const withoutRoot = createDocumentLinks({ ...docs, groups: [] });

    expect(withoutRoot.linkOf("docs/adr/README.md", "../../")).toEqual({
      kind: "page",
      href: "https://github.com/owner/name/tree/0123abc",
    });
  });

  it("http と https の URL は、そのまま別のページとして扱う", () => {
    expect(links.linkOf("docs/adr/README.md", "https://example.com/a")).toEqual({
      kind: "page",
      href: "https://example.com/a",
    });
  });

  it("mailto は、ページではない外部の行き先として扱う", () => {
    expect(links.linkOf("docs/adr/README.md", "mailto:team@example.com")).toEqual({
      kind: "external",
      href: "mailto:team@example.com",
    });
  });

  // ----- 行き先を決められないとき -----
  it("リポジトリの外へ出るパスには、行き先を与えない", () => {
    expect(links.linkOf("docs/adr/README.md", "../../../other.md")).toEqual({
      kind: "unavailable",
    });
  });

  it("元のパスを持たない文書の相対リンクには、行き先を与えない", () => {
    expect(links.linkOf(undefined, "0001-first.md")).toEqual({ kind: "unavailable" });
  });

  it("リポジトリの URL が無ければ、ポータルに無いファイルに行き先を与えない", () => {
    expect(linksWithoutRepository.linkOf("docs/adr/README.md", "../../package.json")).toEqual({
      kind: "unavailable",
    });
  });

  // ----- 画像 -----
  it("docs の下の画像は、配信しているファイルを指す", () => {
    expect(links.imageOf("docs/adr/README.md", "./img/a b.png")).toBe("../adr/img/a%20b.png");
  });

  it("docs の外の画像は、リポジトリの中身を直に返す URL を指す", () => {
    expect(links.imageOf("src/app/README.md", "flow.png")).toBe(
      "https://github.com/owner/name/raw/0123abc/src/app/flow.png",
    );
  });

  it("外部の画像の URL は変えない", () => {
    expect(links.imageOf("docs/adr/README.md", "https://example.com/a.png")).toBe(
      "https://example.com/a.png",
    );
  });

  it("リポジトリの外の画像、元のパスの無い文書の画像、URL を組めない画像には、場所を与えない", () => {
    expect(links.imageOf("README.md", "../a.png")).toBeNull();
    expect(links.imageOf(undefined, "a.png")).toBeNull();
    expect(linksWithoutRepository.imageOf("src/app/README.md", "flow.png")).toBeNull();
  });
});
