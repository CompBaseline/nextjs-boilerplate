// @vitest-environment jsdom

import { createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { SanitizedDocument } from "../sanitize/sanitized-document";
import { DocumentContent, type DocumentNavigation } from "./document-content";

// Mermaid の描画にはブラウザーが必要です（docs-viewer/README.md）。
vi.mock("mermaid", () => ({
  default: { initialize: () => undefined, render: async () => ({ svg: "<svg></svg>" }) },
}));

const document = {
  kind: "document",
  item: { name: "ADR", path: "../adr/0001.md", lang: "en" },
  fragment: "",
  href: "https://example.com/adr/0001.md",
} as const;

function navigationOf(overrides: Partial<DocumentNavigation> = {}): DocumentNavigation {
  return {
    linkOf: () => document,
    imageOf: (src) => `../adr/${src}`,
    onFollow: () => undefined,
    ...overrides,
  };
}

const navigation = navigationOf();

describe("DocumentContent", () => {
  it("木の要素を対応する DOM 要素として描画する", () => {
    render(
      <DocumentContent
        navigation={navigation}
        content={SanitizedDocument.from("<h2>節</h2><p>本文</p>")}
      />,
    );

    expect(screen.getByRole("heading", { level: 2, name: "節" })).toBeInTheDocument();
    expect(screen.getByText("本文")).toBeInTheDocument();
  });

  it("表を表として描画する", () => {
    const html =
      "<table><thead><tr><th>見出し</th></tr></thead><tbody><tr><td>値</td></tr></tbody></table>";

    render(<DocumentContent navigation={navigation} content={SanitizedDocument.from(html)} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "見出し" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "値" })).toBeInTheDocument();
  });

  // ----- link の行き先 -----
  it.each(["document", "heading"] as const)(
    "同じ面の中で移る link（%s）を押すと、頁を移らずに行き先を渡す",
    (kind) => {
      const onFollow = vi.fn();
      const link = kind === "document" ? document : { ...document, kind };

      render(
        <DocumentContent
          content={SanitizedDocument.from('<a href="0001.md">ADR</a>')}
          navigation={navigationOf({ linkOf: () => link, onFollow })}
        />,
      );

      const anchor = screen.getByRole("link", { name: "ADR" });
      const click = createEvent.click(anchor);

      fireEvent(anchor, click);

      expect(anchor).toHaveAttribute("href", "https://example.com/adr/0001.md");
      expect(anchor).not.toHaveAttribute("target");
      expect(click.defaultPrevented).toBe(true);
      expect(onFollow).toHaveBeenCalledExactlyOnceWith(link, anchor);
    },
  );

  it.each(["metaKey", "ctrlKey", "shiftKey", "altKey"])(
    "%s を押しながらの操作は、browser に任せる",
    (key) => {
      const onFollow = vi.fn();

      render(
        <DocumentContent
          content={SanitizedDocument.from('<a href="0001.md">ADR</a>')}
          navigation={navigationOf({ onFollow })}
        />,
      );

      const anchor = screen.getByRole("link", { name: "ADR" });
      const click = createEvent.click(anchor, { [key]: true });

      // jsdom は移動を実装しないので、操作を止めなかったことを見た後で、ここで止める。
      const prevented = vi.fn();
      window.addEventListener(
        "click",
        (event) => {
          prevented(event.defaultPrevented);
          event.preventDefault();
        },
        { once: true },
      );
      fireEvent(anchor, click);

      expect(prevented).toHaveBeenCalledExactlyOnceWith(false);
      expect(onFollow).not.toHaveBeenCalled();
    },
  );

  it("別のページへ出る link は、別のタブで開き、印を添える", () => {
    render(
      <DocumentContent
        content={SanitizedDocument.from('<a href="x.ts">x.ts</a>')}
        navigation={navigationOf({
          linkOf: () => ({ kind: "page", href: "https://example.com/x.ts" }),
        })}
      />,
    );

    const anchor = screen.getByRole("link", { name: "x.ts" });

    expect(anchor).toHaveAttribute("href", "https://example.com/x.ts");
    expect(anchor).toHaveAttribute("target", "_blank");
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
    expect(anchor.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("ページではない外部の行き先は、そのまま渡す", () => {
    render(
      <DocumentContent
        content={SanitizedDocument.from('<a href="mailto:team@example.com">連絡先</a>')}
        navigation={navigationOf({ linkOf: (href) => ({ kind: "external", href }) })}
      />,
    );

    const anchor = screen.getByRole("link", { name: "連絡先" });

    expect(anchor).toHaveAttribute("href", "mailto:team@example.com");
    expect(anchor).not.toHaveAttribute("target");
  });

  it.each([
    ["行き先の無い link", '<a href="../../x">外</a>'],
    ["href を持たない a", "<a>外</a>"],
  ])("%s は、文字だけを出す", (_name, html) => {
    render(
      <DocumentContent
        content={SanitizedDocument.from(html)}
        navigation={navigationOf({ linkOf: () => ({ kind: "unavailable" }) })}
      />,
    );

    expect(screen.getByText("外")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("画像の場所を、行き先の決まりに沿って置き換える", () => {
    render(
      <DocumentContent
        content={SanitizedDocument.from('<img src="a.png" alt="構成">')}
        navigation={navigation}
      />,
    );

    expect(screen.getByRole("img", { name: "構成" })).toHaveAttribute("src", "../adr/a.png");
  });

  // ----- 横に長い内容 -----
  it.each([
    ["Table", "<table><tbody><tr><td>値</td></tr></tbody></table>"],
    ["Code", '<pre><code class="language-ts">const a = 1;</code></pre>'],
  ])("%s を、keyboard で届く領域に入れる", (name, html) => {
    render(<DocumentContent content={SanitizedDocument.from(html)} navigation={navigation} />);

    const area = screen.getByRole("group", { name });

    expect(area).toHaveAttribute("tabindex", "0");
    expect(area).toHaveClass("overflow-x-auto");
    expect(within(area).getByText(/値|const a/)).toBeInTheDocument();
  });

  it("ドキュメント用の組版を既定で当てる", () => {
    const { container } = render(
      <DocumentContent navigation={navigation} content={SanitizedDocument.from("<p>本文</p>")} />,
    );

    expect(container.querySelector('[data-slot="document-content"]')).toHaveClass(
      "typeset",
      "typeset-docs",
    );
  });

  it("className を重ねても組版の class が残る", () => {
    const { container } = render(
      <DocumentContent
        className="max-w-prose"
        navigation={navigation}
        content={SanitizedDocument.from("<p>本文</p>")}
      />,
    );
    const root = container.querySelector('[data-slot="document-content"]');

    expect(root).toHaveClass("typeset", "typeset-docs", "max-w-prose");
  });

  it("native div 属性を外枠へ渡す", () => {
    const { container } = render(
      <DocumentContent
        navigation={navigation}
        content={SanitizedDocument.from("<p>本文</p>")}
        lang="en"
      />,
    );

    expect(container.querySelector('[data-slot="document-content"]')).toHaveAttribute("lang", "en");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <DocumentContent
        navigation={navigation}
        content={SanitizedDocument.from("<h2>節</h2><p>本文</p>")}
      />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("mermaid のコードフェンスを図の器へ差し替える", () => {
    const html = '<pre><code class="language-mermaid">graph LR</code></pre>';

    const { container } = render(
      <DocumentContent navigation={navigation} content={SanitizedDocument.from(html)} />,
    );

    expect(container.querySelector('[data-slot="mermaid-diagram"]')).toBeInTheDocument();
    expect(container.querySelector("pre")).not.toBeInTheDocument();
  });

  it("別の言語のコードブロックは pre のまま描く", () => {
    const html = '<pre><code class="language-ts">const a = 1;</code></pre>';

    const { container } = render(
      <DocumentContent navigation={navigation} content={SanitizedDocument.from(html)} />,
    );

    expect(container.querySelector("pre")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="mermaid-diagram"]')).not.toBeInTheDocument();
  });

  it("本文が空の場合は空の枠を描画する", () => {
    const { container } = render(
      <DocumentContent navigation={navigation} content={SanitizedDocument.from("")} />,
    );

    expect(container.querySelector('[data-slot="document-content"]')?.childNodes).toHaveLength(0);
  });
});
