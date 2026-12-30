// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createDocumentLinks } from "../document-link/document-link";
import type { DocumentVisit } from "../document-trail/use-document-trail";
import { parseMarkdownDocument } from "../markdown/markdown-document";
import { VisitedDocument } from "./visited-document";

const links = createDocumentLinks({
  title: "Docs",
  subtitle: "",
  groups: [],
  referenceLinks: [],
  repository: { url: "https://github.com/owner/name", ref: "0123abc" },
});

const visit: DocumentVisit = {
  id: 1,
  item: { name: "First", path: "./guides/first.md", source: "docs/first.md", lang: "en" },
  content: parseMarkdownDocument("# First\n\n[コード](../src/a.ts)\n\n![図](a.png)\n"),
  fragment: "",
  place: null,
};

describe("VisitedDocument", () => {
  // ----- 表示中の文書 -----
  it("本文を出し、link と画像を元のパスから解決する", () => {
    render(<VisitedDocument isCurrent links={links} onFollow={vi.fn()} visit={visit} />);

    expect(screen.getByRole("link", { name: "コード" })).toHaveAttribute(
      "href",
      "https://github.com/owner/name/blob/0123abc/src/a.ts",
    );
    expect(screen.getByRole("img", { name: "図" })).toHaveAttribute("src", "../a.png");
  });

  it("本文が届くまでは、取得中であることを出す", () => {
    render(
      <VisitedDocument
        isCurrent
        links={links}
        onFollow={vi.fn()}
        visit={{ ...visit, content: null }}
      />,
    );

    expect(screen.getByText("Loading...")).toBeInTheDocument();
  });

  // ----- 移った後の文書 -----
  it("移った後の文書は残すが、focus も読み上げも届かない", () => {
    const { container } = render(
      <VisitedDocument isCurrent={false} links={links} onFollow={vi.fn()} visit={visit} />,
    );

    expect(screen.getByText("コード")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(container.firstElementChild).toHaveAttribute("inert");
    expect(container.firstElementChild).toHaveClass("invisible", "absolute", "h-0");
  });

  it("戻ったときに、同じ要素のまま表に出す", () => {
    const onFollow = vi.fn();
    const { container, rerender } = render(
      <VisitedDocument isCurrent links={links} onFollow={onFollow} visit={visit} />,
    );
    const link = screen.getByRole("link", { name: "コード" });

    rerender(<VisitedDocument isCurrent={false} links={links} onFollow={onFollow} visit={visit} />);
    rerender(<VisitedDocument isCurrent links={links} onFollow={onFollow} visit={visit} />);

    expect(screen.getByRole("link", { name: "コード" })).toBe(link);
    expect(container.firstElementChild).not.toHaveAttribute("inert");
    for (const hiding of ["invisible", "absolute", "h-0", "overflow-hidden"]) {
      expect(container.firstElementChild).not.toHaveClass(hiding);
    }
  });
});
