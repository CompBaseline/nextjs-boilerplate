// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { goToHeading, goToTop, readPlace, restorePlace } from "./reading-place";

const scrollIntoView = vi.fn();

function surfaceOf(html: string): HTMLElement {
  const surface = document.createElement("div");

  surface.innerHTML = html;
  document.body.append(surface);

  return surface;
}

function find(surface: HTMLElement, selector: string): HTMLElement {
  const found = surface.querySelector<HTMLElement>(selector);

  if (found === null) {
    throw new Error(`見つからない: ${selector}`);
  }

  return found;
}

beforeEach(() => {
  // jsdom は scrollIntoView を実装しない。呼ばれた要素だけを見たいので差し替える。
  Element.prototype.scrollIntoView = scrollIntoView;
});

afterEach(() => {
  document.body.replaceChildren();
  scrollIntoView.mockReset();
});

const LINKS =
  '<a href="#x" id="page">別</a><a href="#a" data-document-link>一</a><a href="#b" id="second" data-document-link>二</a>';

describe("readPlace", () => {
  // ----- 正常系 -----
  it("送った量と、文書の中で移る link の何番目かを読む", () => {
    const surface = surfaceOf(LINKS);

    surface.scrollTop = 120;

    expect(readPlace(surface, find(surface, "#second"))).toEqual({ scrollTop: 120, linkIndex: 1 });
  });

  // ----- 面が無いとき -----
  it("面が無ければ、先頭を指す", () => {
    expect(readPlace(null, document.createElement("a"))).toEqual({ scrollTop: 0, linkIndex: -1 });
  });
});

describe("restorePlace", () => {
  // ----- 正常系 -----
  it("送った量と、押した link への focus を戻す", () => {
    const surface = surfaceOf(LINKS);

    restorePlace(surface, { scrollTop: 120, linkIndex: 1 });

    expect(surface.scrollTop).toBe(120);
    expect(find(surface, "#second")).toHaveFocus();
  });

  // ----- link が無いとき -----
  it("link が見つからなければ、送った量だけを戻す", () => {
    const surface = surfaceOf(LINKS);

    restorePlace(surface, { scrollTop: 120, linkIndex: -1 });

    expect(surface.scrollTop).toBe(120);
    expect(document.body).toHaveFocus();
  });
});

describe("goToTop", () => {
  // ----- 正常系 -----
  it("先頭へ戻し、題へ focus する", () => {
    const surface = surfaceOf('<h2 tabindex="-1">題</h2>');

    surface.scrollTop = 120;
    goToTop(surface, find(surface, "h2"));

    expect(surface.scrollTop).toBe(0);
    expect(find(surface, "h2")).toHaveFocus();
  });

  // ----- 題が無いとき -----
  it("題が無くても、先頭へは戻す", () => {
    const surface = surfaceOf("");

    surface.scrollTop = 120;
    goToTop(surface, null);

    expect(surface.scrollTop).toBe(0);
  });
});

describe("goToHeading", () => {
  const HEADINGS =
    '<h2 data-anchors="節" tabindex="-1">節</h2><h2 data-anchors="次の節 next" id="next" tabindex="-1">次の節</h2>';

  // ----- 正常系 -----
  it.each(["next", "Next", "次の節"])("錨 %s を持つ見出しへ送り、focus する", (fragment) => {
    const surface = surfaceOf(HEADINGS);
    const heading = find(surface, "#next");

    goToHeading(surface, fragment);

    expect(heading).toHaveFocus();
    expect(scrollIntoView.mock.contexts).toEqual([heading]);
  });

  // ----- 見出しが無いとき -----
  it("錨の一部だけが同じ見出しへは送らない", () => {
    goToHeading(surfaceOf(HEADINGS), "次の");

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("面が無ければ何もしない", () => {
    goToHeading(null, "next");

    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
