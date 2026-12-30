// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { goToHeading, goToTop, readPlace, restorePlace } from "./reading-place";

const scrollIntoView = vi.fn();

function surfaceOf(html: string): HTMLElement {
  const surface = document.createElement("div");

  surface.append(...new DOMParser().parseFromString(html, "text/html").body.childNodes);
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

describe("readPlace", () => {
  // ----- 正常系 -----
  it("送った量と、押した link を読む", () => {
    const surface = surfaceOf('<a href="#x">一</a>');
    const link = find(surface, "a");

    surface.scrollTop = 120;

    expect(readPlace(surface, link)).toEqual({ scrollTop: 120, link });
  });

  // ----- 面が無いとき -----
  it("面が無ければ、先頭と見なす", () => {
    const link = document.createElement("a");

    expect(readPlace(null, link)).toEqual({ scrollTop: 0, link });
  });
});

describe("restorePlace", () => {
  // ----- 正常系 -----
  it("送った量を戻し、押した link へ focus して、縦にも横にも見える所へ出す", () => {
    const surface = surfaceOf('<a href="#x">一</a>');
    const link = find(surface, "a");

    restorePlace(surface, { scrollTop: 120, link });

    expect(surface.scrollTop).toBe(120);
    expect(link).toHaveFocus();
    expect(scrollIntoView.mock.contexts).toEqual([link]);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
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

  // ----- 面か題が無いとき -----
  it("題が無くても、先頭へは戻す", () => {
    const surface = surfaceOf("");

    surface.scrollTop = 120;
    goToTop(surface, null);

    expect(surface.scrollTop).toBe(0);
  });

  it("面が無くても、題へは focus する", () => {
    const title = find(surfaceOf('<h2 tabindex="-1">題</h2>'), "h2");

    goToTop(null, title);

    expect(title).toHaveFocus();
  });
});

describe("goToHeading", () => {
  const LEFT =
    '<div data-slot="visited-document" aria-hidden="true"><h2 data-anchors="next">前の文書</h2></div>';
  const CURRENT =
    '<div data-slot="visited-document"><h2 data-anchors="節" tabindex="-1">節</h2><h2 data-anchors="次の節 next" id="next" tabindex="-1">次の節</h2></div>';

  // ----- 正常系 -----
  it.each(["next", "Next", "次の節"])(
    "錨 %s を持つ、表示中の文書の見出しへ送り、focus する",
    (fragment) => {
      const surface = surfaceOf(LEFT + CURRENT);
      const heading = find(surface, "#next");

      goToHeading(surface, fragment);

      expect(heading).toHaveFocus();
      expect(scrollIntoView.mock.contexts).toEqual([heading]);
    },
  );

  // ----- 見出しが無いとき -----
  it.each([
    ["錨の一部だけが同じ見出し", LEFT + CURRENT, "次の"],
    ["隠した文書だけに在る見出し", LEFT, "next"],
  ])("%sへは送らない", (_name, html, fragment) => {
    goToHeading(surfaceOf(html), fragment);

    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("面が無ければ何もしない", () => {
    goToHeading(null, "next");

    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
