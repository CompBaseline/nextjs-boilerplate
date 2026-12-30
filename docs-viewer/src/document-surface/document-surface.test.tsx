// @vitest-environment jsdom

import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { useCallback } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { DocsJson, PortalItem } from "../docs-json/docs-json";
import { createDocumentLinks } from "../document-link/document-link";
import { useDocumentTrail } from "../document-trail/use-document-trail";
import { DocumentSurface } from "./document-surface";

function itemOf(name: string): PortalItem {
  return { name, path: `./guides/${name}.md`, source: `docs/${name}.md`, lang: "en" };
}

const first = itemOf("first");

const guide: PortalItem = {
  name: "guide",
  path: "./guides/guide.md",
  source: "src/app/README.md",
  lang: "en",
};

const docs: DocsJson = {
  title: "Docs",
  subtitle: "",
  groups: [
    {
      title: "Group",
      slug: "group",
      sections: [
        {
          id: "section",
          slug: "section",
          title: "Section",
          items: [first, itemOf("second"), itemOf("third"), guide],
        },
      ],
    },
  ],
  referenceLinks: [],
};

const links = createDocumentLinks({
  ...docs,
  repository: { url: "https://github.com/owner/name", ref: "0123abc" },
});

function Harness() {
  const trail = useDocumentTrail();
  const { open } = trail;
  const onOpen = useCallback(() => open(first), [open]);

  return (
    <>
      <button onClick={onOpen} type="button">
        開く
      </button>
      <DocumentSurface links={links} trail={trail} />
    </>
  );
}

const server = setupServer(
  http.get("*/guides/first.md", () =>
    HttpResponse.text(
      "# First\n\n[同じ文書](#状態) [先頭](first.md) [次](second.md) [見出し](second.md#状態)\n\n![図](a.png)\n\n## 状態\n",
    ),
  ),
  http.get("*/guides/second.md", () =>
    HttpResponse.text("# Second\n\n[先](third.md)\n\n## 状態\n"),
  ),
  http.get("*/guides/third.md", () =>
    HttpResponse.text("# Third\n\n[別の階層](../src/app/README.md)\n"),
  ),
  http.get("*/guides/guide.md", () =>
    HttpResponse.text("# Guide\n\n![構成](../../docs/img/b.png)\n\n[隣](page.tsx)\n"),
  ),
);

const scrollIntoView = vi.fn();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

beforeEach(() => {
  // jsdom は scrollIntoView を実装しない。呼ばれた要素だけを見たいので差し替える。
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  server.resetHandlers();
  scrollIntoView.mockReset();
});

afterAll(() => server.close());

async function openFirst() {
  const rendered = render(<Harness />);

  fireEvent.click(screen.getByRole("button", { name: "開く" }));
  await screen.findByRole("heading", { level: 1, name: "First" });

  return rendered;
}

async function follow(link: string, heading: string) {
  fireEvent.click(screen.getByRole("link", { name: link }));
  await screen.findByRole("heading", { level: 1, name: heading });
}

describe("DocumentSurface", () => {
  // ----- 開いた文書 -----
  it("開いた文書の題と本文を出し、戻るボタンは出さない", async () => {
    await openFirst();

    expect(screen.getByRole("dialog", { name: "first" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "図" })).toHaveAttribute("src", "../a.png");
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  // ----- link で移る -----
  it("本文の link で移ると、題へ focus し、前の文書へ戻るボタンを出す", async () => {
    await openFirst();
    server.use(http.get("*/guides/second.md", () => delay("infinite")));

    const dialog = screen.getByRole("dialog");

    dialog.scrollTop = 120;
    fireEvent.click(screen.getByRole("link", { name: "次" }));

    expect(screen.getByRole("dialog", { name: "second" })).toBe(dialog);
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    expect(dialog.scrollTop).toBe(0);
    expect(screen.getByRole("heading", { name: "second" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Back to first" })).toBeInTheDocument();
  });

  it("見出しを指す link で移ると、本文が出た後にその見出しへ送る", async () => {
    await openFirst();
    await follow("見出し", "Second");

    const heading = screen.getByRole("heading", { level: 2, name: "状態" });

    expect(heading).toHaveFocus();
    expect(scrollIntoView.mock.contexts).toEqual([heading]);
  });

  it("同じ文書の見出しへの link は、文書も URL も変えずにその見出しへ送る", async () => {
    await openFirst();

    const link = screen.getByRole("link", { name: "同じ文書" });
    const click = createEvent.click(link);

    fireEvent(link, click);

    expect(click.defaultPrevented).toBe(true);
    expect(screen.getByRole("heading", { level: 2, name: "状態" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("同じ文書の先頭への link は、取り直さずに先頭へ送る", async () => {
    await openFirst();
    server.use(http.get("*/guides/first.md", () => new HttpResponse(null, { status: 404 })));

    const dialog = screen.getByRole("dialog");

    dialog.scrollTop = 120;
    fireEvent.click(screen.getByRole("link", { name: "先頭" }));

    expect(dialog.scrollTop).toBe(0);
    expect(screen.getByRole("heading", { name: "first" })).toHaveFocus();
    expect(screen.getByRole("heading", { level: 1, name: "First" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("前の文書にも同じ見出しが在るとき、移った先の見出しへ送る", async () => {
    await openFirst();
    await follow("見出し", "Second");

    const [heading] = scrollIntoView.mock.contexts;

    expect(heading).toBe(screen.getByRole("heading", { level: 2, name: "状態" }));
    expect(screen.getAllByText("状態")).toHaveLength(2);
  });

  it("別の階層の文書へ移ったら、link と画像を移った先から解決する", async () => {
    await openFirst();
    await follow("次", "Second");
    await follow("先", "Third");
    await follow("別の階層", "Guide");

    expect(screen.getByRole("img", { name: "構成" })).toHaveAttribute("src", "../img/b.png");
    expect(screen.getByRole("link", { name: "隣" })).toHaveAttribute(
      "href",
      "https://github.com/owner/name/blob/0123abc/src/app/page.tsx",
    );
  });

  // ----- 前の文書へ戻る -----
  it("戻ると、読んでいた位置と、押した link への focus を戻す", async () => {
    await openFirst();
    screen.getByRole("dialog").scrollTop = 120;

    const link = screen.getByRole("link", { name: "次" });

    await follow("次", "Second");

    fireEvent.click(screen.getByRole("button", { name: "Back to first" }));

    expect(screen.getByRole("heading", { level: 1, name: "First" })).toBeInTheDocument();
    expect(screen.getByRole("dialog").scrollTop).toBe(120);
    expect(link).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("2 つ続けて移ったら、1 つ前の題を出しながら 1 つずつ戻る", async () => {
    await openFirst();
    await follow("次", "Second");
    await follow("先", "Third");

    fireEvent.click(screen.getByRole("button", { name: "Back to second" }));
    expect(screen.getByRole("dialog", { name: "second" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back to first" }));
    expect(screen.getByRole("dialog", { name: "first" })).toBeInTheDocument();
  });

  // ----- 閉じる -----
  it("閉じてから開き直すと、たどった文書は残っていない", async () => {
    await openFirst();
    await follow("次", "Second");

    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "開く" }));
    await screen.findByRole("heading", { level: 1, name: "First" });

    expect(screen.queryByRole("button", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { baseElement } = await openFirst();
    await follow("次", "Second");

    expect(
      (
        await axe(baseElement, {
          rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });
});
