// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, type ReactNode, StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import { hideableArea } from "@/components/personal-layer.fixture";

import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerLog,
  MessageScrollerViewport,
} from "./message-scroller";

const VIEWPORT_HEIGHT = 200;
const CONTENT_HEIGHT = 1000;

type ScrollMetrics = { clientHeight: number; scrollHeight: number; scrollTop: number };

const metrics = new WeakMap<HTMLElement, ScrollMetrics>();
let resizeObservers: { callback: ResizeObserverCallback; targets: Set<Element> }[] = [];

function metricsOf(element: HTMLElement): ScrollMetrics {
  const current = metrics.get(element);

  if (current) {
    return current;
  }

  const created: ScrollMetrics = {
    clientHeight: VIEWPORT_HEIGHT,
    scrollHeight: CONTENT_HEIGHT,
    scrollTop: 0,
  };
  metrics.set(element, created);

  return created;
}

function maxScrollTop(element: HTMLElement): number {
  const { clientHeight, scrollHeight } = metricsOf(element);

  return Math.max(0, scrollHeight - clientHeight);
}

function getViewport(): HTMLElement {
  return screen.getByRole("region", { name: "やり取り" });
}

/** 項目を並べる領域。 */
function getContent(): HTMLElement {
  const content = document.querySelector<HTMLElement>('[data-slot="message-scroller-content"]');

  if (content === null) {
    throw new Error("項目を並べる領域がありません");
  }

  return content;
}

/** 利用者が viewport を動かしたことを、jsdom に無い layout の代わりに再現する。 */
function scrollTo(element: HTMLElement, top: number): void {
  metricsOf(element).scrollTop = Math.min(Math.max(0, top), maxScrollTop(element));
  // **ここは `user-event` を使いません。**スクロールは押す・打つといった入力ではなく、
  // 位置が変わったという通知そのものです。
  fireEvent.scroll(element);
}

/** このケースの間だけ、scroll が止まったことを知らせないブラウザーにする。 */
function hideScrollEnd(): void {
  const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "onscrollend");

  if (original === undefined) {
    throw new Error("jsdom が onscrollend を持っていません");
  }

  Reflect.deleteProperty(HTMLElement.prototype, "onscrollend");
  onTestFinished(() => {
    Object.defineProperty(HTMLElement.prototype, "onscrollend", original);
  });
}

/** 動き続けていた scroll が、いまの位置で止まったことを知らせる。 */
function endScroll(element: HTMLElement): void {
  fireEvent(element, new Event("scrollend"));
}

/** 寸法の変化を、その要素を見張っている ResizeObserver だけへ通知する。 */
function notifyResize(target: Element): void {
  for (const { callback, targets } of resizeObservers) {
    if (targets.has(target)) {
      callback([], { disconnect: () => {}, observe: () => {}, unobserve: () => {} });
    }
  }
}

/** 内容が伸びたことを ResizeObserver の通知として再現する。 */
function growContent(element: HTMLElement, by: number): void {
  metricsOf(element).scrollHeight += by;
  notifyResize(getContent());
}

/** 内容はそのままで枠の高さだけが変わったことを再現する。 */
function resizeViewport(element: HTMLElement, height: number): void {
  const current = metricsOf(element);
  const before = current.scrollTop;
  current.clientHeight = height;
  current.scrollTop = Math.min(before, maxScrollTop(element));

  if (current.scrollTop !== before) {
    fireEvent.scroll(element);
  }

  notifyResize(element);
}

beforeAll(() => {
  // jsdom は layout を持たないため scroll 量が常に 0 になる。実装から scroll 制御を落とさず、
  // 測定に使う 3 つの値と scrollTo をここで代替する。
  for (const name of ["clientHeight", "scrollHeight"] as const) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return metricsOf(this)[name];
      },
    });
  }

  Object.defineProperty(HTMLElement.prototype, "scrollTop", {
    configurable: true,
    get(this: HTMLElement) {
      return metricsOf(this).scrollTop;
    },
    set(this: HTMLElement, value: number) {
      metricsOf(this).scrollTop = Math.min(Math.max(0, value), maxScrollTop(this));
    },
  });

  Object.defineProperty(Element.prototype, "scrollTo", {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      // 滑らかな移動は呼んだ時点では進まない。途中の位置と停止は、各ケースが知らせる。
      if (options.behavior !== "smooth") {
        this.scrollTop = options.top ?? 0;
      }
    },
  });

  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      readonly targets = new Set<Element>();
      constructor(callback: ResizeObserverCallback) {
        resizeObservers.push({ callback, targets: this.targets });
      }
      disconnect() {
        this.targets.clear();
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      unobserve(target: Element) {
        this.targets.delete(target);
      }
    },
  });
});

afterAll(() => {
  for (const name of ["clientHeight", "scrollHeight", "scrollTop"]) {
    Reflect.deleteProperty(HTMLElement.prototype, name);
  }

  Reflect.deleteProperty(Element.prototype, "scrollTo");
  Reflect.deleteProperty(globalThis, "ResizeObserver");
});

beforeEach(() => {
  resizeObservers = [];
});

function Fixture({
  autoFollow,
  scrollEdgeThreshold,
  viewportKey,
}: {
  autoFollow?: boolean;
  scrollEdgeThreshold?: number;
  viewportKey?: string;
}) {
  return (
    <MessageScroller autoFollow={autoFollow} scrollEdgeThreshold={scrollEdgeThreshold}>
      <MessageScrollerViewport aria-label="やり取り" key={viewportKey}>
        <MessageScrollerContent>
          <p>1 件目</p>
          <p>2 件目</p>
        </MessageScrollerContent>
      </MessageScrollerViewport>
      <MessageScrollerButton />
    </MessageScroller>
  );
}

/** このケースの間だけ、最初に映す位置の指定を持つブラウザーにする。 */
function supportInitialTarget(): void {
  Object.defineProperty(CSSStyleDeclaration.prototype, "scrollInitialTarget", {
    configurable: true,
    value: "",
  });
  onTestFinished(() => {
    Reflect.deleteProperty(CSSStyleDeclaration.prototype, "scrollInitialTarget");
  });
}

/**
 * サーバーの HTML を置く。
 *
 * @param ui - 描く物
 * @returns 置いた場所
 */
function placeServerHtml(ui: ReactNode): HTMLElement {
  const container = document.createElement("div");
  // 要素で包まないと、先頭のコメントが body の外へ出て、React が目印を見失う。
  const { body } = new DOMParser().parseFromString(renderToString(<div>{ui}</div>), "text/html");
  container.append(...(body.firstElementChild?.childNodes ?? []));
  document.body.append(container);
  onTestFinished(() => container.remove());

  return container;
}

/**
 * サーバーの HTML を置き、枠の位置を `top` にしてから hydration する。
 *
 * @param top - hydration の前の位置
 * @param ui - 描く物
 * @returns スクロールする枠と、描き直す関数
 */
function hydrateAt(top: number, ui: ReactNode = <Fixture />) {
  const container = placeServerHtml(ui);
  const served = getViewport();
  metricsOf(served).scrollTop = top;

  const { rerender } = render(ui, { container, hydrate: true });
  const viewport = getViewport();
  // 作り直されていれば、引き継いだ枠を確かめたことにならない。
  expect(viewport).toBe(served);
  // ResizeObserver は、見張り始めたときにも 1 回知らせる。
  act(() => notifyResize(viewport));

  return { viewport, rerender };
}

const ITEM_HEIGHT = 100;

/** 高さのそろった項目を、`from` 番から `to` 番まで並べる。 */
function Items({ from, isMarked = true, to }: { from: number; isMarked?: boolean; to: number }) {
  const numbers = Array.from({ length: to - from + 1 }, (_, index) => from + index);

  return (
    <MessageScroller>
      <MessageScrollerViewport aria-label="やり取り">
        <MessageScrollerContent>
          {numbers.map((number) => (
            <p data-item="" data-scroll-anchor={isMarked ? "" : undefined} key={number}>
              {number} 件目
            </p>
          ))}
        </MessageScrollerContent>
      </MessageScrollerViewport>
      <MessageScrollerButton />
    </MessageScroller>
  );
}

describe("MessageScroller", () => {
  it("スクロールする枠を名前つきの region として公開する", () => {
    render(<Fixture />);

    const viewport = getViewport();

    expect(viewport.tagName).toBe("SECTION");
    expect(viewport).toHaveAttribute("tabindex", "0");
  });

  it("初期表示で末尾を映す", () => {
    render(<Fixture />);

    const viewport = getViewport();

    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
  });

  it("末尾にいる間は末尾へ戻す操作を置かない", () => {
    render(<Fixture />);

    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("上へ動かすと追従を外し、末尾へ戻す操作が現れる", () => {
    render(<Fixture />);

    scrollTo(getViewport(), 0);

    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾へ戻す操作を押すと、末尾に着くまでの途中でも着いた後でも操作が現れない", async () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    scrollTo(viewport, 400);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    scrollTo(viewport, maxScrollTop(viewport));
    endScroll(viewport);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("末尾へ戻す操作は、滑らかに末尾まで動かすよう求める", async () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    const requested = vi.spyOn(viewport, "scrollTo");

    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    expect(requested).toHaveBeenCalledExactlyOnceWith({ behavior: "smooth", top: CONTENT_HEIGHT });
  });

  it("末尾へ戻す途中で上へ動かすと、操作が再び現れる", async () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    scrollTo(viewport, 400);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
    scrollTo(viewport, 300);

    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾へ戻す途中で止まると、操作が再び現れる", async () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    scrollTo(viewport, 400);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
    endScroll(viewport);

    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾へ戻す操作を押すと、focus をスクロールする枠へ移す", async () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    expect(viewport).toHaveFocus();
  });

  it("操作に focus を置いたまま自分で末尾まで動かしても、focus をスクロールする枠へ移す", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    act(() => screen.getByRole("button", { name: "最新へ移動" }).focus());

    scrollTo(viewport, maxScrollTop(viewport));

    expect(viewport).toHaveFocus();
  });

  it("操作に focus が無ければ、操作が消えても focus を動かさない", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    scrollTo(viewport, maxScrollTop(viewport));

    expect(document.body).toHaveFocus();
  });

  it("隠れている間に、focus を持っていた操作が消えたら、見えた後に、focus をスクロールする枠へ移す", () => {
    const { hide, show, wrapper } = hideableArea();
    render(<Fixture />, { wrapper });
    const viewport = getViewport();
    scrollTo(viewport, 0);
    act(() => screen.getByRole("button", { name: "最新へ移動" }).focus());
    act(hide);
    scrollTo(viewport, maxScrollTop(viewport));
    expect(document.body).toHaveFocus();

    act(show);

    expect(viewport).toHaveFocus();
  });

  it("隠れている間に操作が消え、見えたときに focus がほかにあれば、奪わない", () => {
    const { hide, show, wrapper } = hideableArea();
    render(<Fixture />, { wrapper });
    render(<input aria-label="検索" />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    act(() => screen.getByRole("button", { name: "最新へ移動" }).focus());
    act(hide);
    scrollTo(viewport, maxScrollTop(viewport));
    act(() => screen.getByLabelText("検索").focus());

    act(show);

    expect(screen.getByLabelText("検索")).toHaveFocus();
  });

  it("末尾にいる間は内容が増えても末尾へ追従する", () => {
    render(<Fixture />);
    const viewport = getViewport();

    growContent(viewport, 500);

    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("追従を外した後は内容が増えても位置を保つ", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    growContent(viewport, 500);

    expect(viewport.scrollTop).toBe(0);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾にいるときに枠が縮むと、末尾を映し直す", () => {
    render(<Fixture />);
    const viewport = getViewport();

    resizeViewport(viewport, 120);

    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - 120);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("上を読んでいるときに枠が縮んでも位置を保つ", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 300);

    resizeViewport(viewport, 120);

    expect(viewport.scrollTop).toBe(300);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾にいるときに枠が広がっても末尾を映し、縮め直しても追従が続く", () => {
    render(<Fixture />);
    const viewport = getViewport();

    resizeViewport(viewport, 400);

    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - 400);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    resizeViewport(viewport, 120);

    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - 120);
  });

  it("上を読んでいるときに枠が末尾まで広がっても追従を戻さず、縮め直した位置を保つ", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 300);

    resizeViewport(viewport, 750);

    expect(viewport.scrollTop).toBe(250);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    act(() => resizeViewport(viewport, VIEWPORT_HEIGHT));

    expect(viewport.scrollTop).toBe(250);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("上を読んでいるときに位置が 1px だけ詰められても追従を戻さない", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 300);

    resizeViewport(viewport, 701);

    expect(viewport.scrollTop).toBe(299);

    act(() => resizeViewport(viewport, VIEWPORT_HEIGHT));

    expect(viewport.scrollTop).toBe(299);
  });

  it("枠が広がるのと同時に上へ動かしても追従を外す", () => {
    render(<Fixture />);
    const viewport = getViewport();
    metricsOf(viewport).clientHeight = 300;

    scrollTo(viewport, 500);
    act(() => notifyResize(viewport));

    expect(viewport.scrollTop).toBe(500);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("autoFollow を切ったまま枠が縮むと、位置を保って末尾へ戻す操作を出す", () => {
    render(<Fixture autoFollow={false} />);
    const viewport = getViewport();
    const before = viewport.scrollTop;

    act(() => resizeViewport(viewport, 120));

    expect(viewport.scrollTop).toBe(before);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("autoFollow を切ると末尾にいても追従しない", () => {
    render(<Fixture autoFollow={false} />);
    const viewport = getViewport();
    const before = viewport.scrollTop;

    growContent(viewport, 500);

    expect(viewport.scrollTop).toBe(before);
  });

  it("autoFollow を切った構成では、内容が伸びて末尾から離れると末尾へ戻す操作を出す", () => {
    render(<Fixture autoFollow={false} />);
    const viewport = getViewport();
    scrollTo(viewport, maxScrollTop(viewport));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    act(() => growContent(viewport, 500));

    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("autoFollow を切った構成で末尾へ戻す途中に内容が伸びても、止まるまで操作が現れない", async () => {
    render(<Fixture autoFollow={false} />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));
    scrollTo(viewport, 400);

    act(() => growContent(viewport, 500));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    endScroll(viewport);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("止まったことを知らせないブラウザーでは、末尾へ戻す途中に内容が伸びると操作が再び現れる", async () => {
    hideScrollEnd();
    render(<Fixture autoFollow={false} />);
    const viewport = getViewport();
    scrollTo(viewport, 0);
    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    const formerEnd = maxScrollTop(viewport);

    act(() => growContent(viewport, 500));
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();

    scrollTo(viewport, formerEnd);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("末尾へ戻す途中で枠が作り直されても、内容が伸びて末尾から離れると操作が現れる", async () => {
    const { rerender } = render(<Fixture autoFollow={false} viewportKey="before" />);
    scrollTo(getViewport(), 0);
    await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));

    rerender(<Fixture autoFollow={false} viewportKey="after" />);
    act(() => growContent(getViewport(), 500));

    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("scrollEdgeThreshold までの隔たりは末尾とみなし、越えると末尾へ戻す操作を出す", () => {
    render(<Fixture scrollEdgeThreshold={40} />);
    const viewport = getViewport();

    scrollTo(viewport, maxScrollTop(viewport) - 40);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    scrollTo(viewport, maxScrollTop(viewport) - 41);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("追従している間は、末尾へ届かない下方向の移動を挟んでも追従を続ける", () => {
    render(<Fixture />);
    const viewport = getViewport();
    metricsOf(viewport).scrollHeight += 500;

    scrollTo(viewport, 900);
    act(() => growContent(viewport, 500));

    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
  });

  it("呼び出し元の onScroll も呼ぶ", () => {
    const onScroll = vi.fn();
    render(
      <MessageScroller>
        <MessageScrollerViewport aria-label="やり取り" onScroll={onScroll} />
      </MessageScroller>,
    );

    scrollTo(getViewport(), 0);

    expect(onScroll).toHaveBeenCalledTimes(1);
  });

  it("末尾へ戻す操作の文言を呼び出し元が置き換えられる", () => {
    render(
      <MessageScroller>
        <MessageScrollerViewport aria-label="やり取り">
          <MessageScrollerContent>
            <p>1 件目</p>
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton>最新の発言へ</MessageScrollerButton>
      </MessageScroller>,
    );

    scrollTo(getViewport(), 0);

    expect(screen.getByRole("button", { name: "最新の発言へ" })).toBeVisible();
  });

  it("末尾へ届かない下方向の移動では追従を戻さない", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    scrollTo(viewport, 400);
    growContent(viewport, 500);

    expect(viewport.scrollTop).toBe(400);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
  });

  it("自分で末尾まで戻すと追従も戻る", () => {
    render(<Fixture />);
    const viewport = getViewport();
    scrollTo(viewport, 0);

    scrollTo(viewport, maxScrollTop(viewport));
    growContent(viewport, 500);

    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("viewport を持たない構成でも例外を出さない", () => {
    render(
      <MessageScroller>
        <MessageScrollerContent>
          <p>1 件目</p>
        </MessageScrollerContent>
        <MessageScrollerButton />
      </MessageScroller>,
    );

    expect(() => growContent(getContent(), 500)).not.toThrow();
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("viewport を持たず追従もしない構成でも例外を出さない", () => {
    render(
      <MessageScroller autoFollow={false}>
        <MessageScrollerContent>
          <p>1 件目</p>
        </MessageScrollerContent>
      </MessageScroller>,
    );

    expect(() => growContent(getContent(), 500)).not.toThrow();
  });

  it("呼び出し元の ref へ viewport と一覧の要素を渡す", () => {
    const viewportRef: { current: HTMLElement | null } = { current: null };
    let contentElement: HTMLElement | null = null;
    const captureContent = (element: HTMLDivElement | null) => {
      contentElement = element;
    };

    render(
      <MessageScroller>
        <MessageScrollerViewport aria-label="やり取り" ref={viewportRef}>
          <MessageScrollerContent ref={captureContent}>
            <p>1 件目</p>
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>,
    );

    expect(viewportRef.current).toBe(getViewport());
    expect(contentElement).toBe(getContent());
  });

  it("呼び出し元の ref へ末尾へ戻す操作の要素を渡す", () => {
    const buttonRef: { current: HTMLButtonElement | null } = { current: null };
    render(
      <MessageScroller>
        <MessageScrollerViewport aria-label="やり取り" />
        <MessageScrollerButton ref={buttonRef} />
      </MessageScroller>,
    );

    scrollTo(getViewport(), 0);

    expect(buttonRef.current).toBe(screen.getByRole("button", { name: "最新へ移動" }));

    scrollTo(getViewport(), maxScrollTop(getViewport()));

    expect(buttonRef.current).toBeNull();
  });

  it("MessageScroller の外で subcomponent を使うと知らせる", () => {
    expect(() => render(<MessageScrollerViewport aria-label="やり取り" />)).toThrow(
      "MessageScrollerViewport は MessageScroller の中で使ってください。",
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<Fixture />);

    const result = await axe(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });

    expect(result.violations).toEqual([]);
  });

  describe("上に足したとき", () => {
    beforeEach(() => {
      const original = Element.prototype.getBoundingClientRect;
      const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element,
      ) {
        const index = [...document.querySelectorAll("[data-item]")].indexOf(this);

        return index === -1
          ? original.call(this)
          : new DOMRect(0, index * ITEM_HEIGHT - getViewport().scrollTop, 0, ITEM_HEIGHT);
      });

      return () => spy.mockRestore();
    });

    /** 項目が変わって高さが増え、寸法の通知がまだ届いていないところまで進める。 */
    async function change(rerender: (ui: ReactNode) => void, ui: ReactNode, by: number) {
      metricsOf(getViewport()).scrollHeight += by * ITEM_HEIGHT;
      await act(async () => rerender(ui));
    }

    /** 高さが変わったことの通知を届ける。 */
    function notifyGrowth(): void {
      act(() => notifyResize(getContent()));
    }

    it.each([
      { where: "先頭", top: 0 },
      { where: "途中", top: 250 },
    ])("$whereで読んでいた項目の位置を保つ", async ({ top }) => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      scrollTo(viewport, top);

      await change(rerender, <Items from={6} to={20} />, 5);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(top + 5 * ITEM_HEIGHT);
    });

    it("末尾にいて同時に新着が届いても、末尾へ飛ばさず、最新へ移動する操作を出す", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();

      await change(rerender, <Items from={6} to={21} />, 6);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(maxScrollTop(viewport) - ITEM_HEIGHT);
      expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
    });

    it("足した後に末尾にいれば、次の新着には追従する", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      await change(rerender, <Items from={6} to={20} />, 5);
      notifyGrowth();

      await change(rerender, <Items from={6} to={21} />, 1);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    });

    it("新着へ追従した直後に足しても、末尾にいる扱いを保つ", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      await change(rerender, <Items from={11} to={21} />, 1);
      notifyGrowth();

      await change(rerender, <Items from={6} to={21} />, 5);
      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
      await change(rerender, <Items from={6} to={22} />, 1);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    });

    it("足した直後に利用者が動かした分は、戻さない", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      scrollTo(viewport, 250);

      await change(rerender, <Items from={6} to={20} />, 5);
      expect(viewport.scrollTop).toBe(750);
      scrollTo(viewport, 650);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(650);
    });

    it("末尾へ戻す途中なら、増えた後の末尾へ着いて追従を続ける", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      scrollTo(viewport, 0);
      await userEvent.click(screen.getByRole("button", { name: "最新へ移動" }));
      scrollTo(viewport, 400);

      await change(rerender, <Items from={6} to={20} />, 5);
      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
      expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
      notifyGrowth();
      await change(rerender, <Items from={6} to={21} />, 1);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    });

    it("追従を外した後に枠が末尾まで広がっていても、足したことで追従を戻さない", async () => {
      const { rerender } = render(<Items from={11} to={20} />);
      const viewport = getViewport();
      scrollTo(viewport, 300);
      act(() => resizeViewport(viewport, 750));

      await change(rerender, <Items from={6} to={20} />, 5);
      expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
      scrollTo(viewport, viewport.scrollTop);
      notifyGrowth();
      await change(rerender, <Items from={6} to={21} />, 1);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(maxScrollTop(viewport) - ITEM_HEIGHT);
      expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();
    });

    it("印の無い項目では位置を合わせない", async () => {
      const { rerender } = render(<Items from={11} isMarked={false} to={20} />);
      const viewport = getViewport();
      scrollTo(viewport, 250);

      await change(rerender, <Items from={6} isMarked={false} to={20} />, 5);
      notifyGrowth();

      expect(viewport.scrollTop).toBe(250);
    });
  });

  // 枠が付いたときの位置

  it.each([
    { where: "途中", top: 250 },
    { where: "先頭", top: 0 },
  ])("hydration の前に$whereへ動かされていれば、その位置から、追従せずに始める", ({ top }) => {
    supportInitialTarget();

    const { viewport } = hydrateAt(top);
    expect(viewport.scrollTop).toBe(top);
    expect(screen.getByRole("button", { name: "最新へ移動" })).toBeVisible();

    act(() => growContent(viewport, 500));
    expect(viewport.scrollTop).toBe(top);
  });

  it("hydration の前から末尾にいれば、追従して始める", () => {
    supportInitialTarget();

    const { viewport } = hydrateAt(CONTENT_HEIGHT - VIEWPORT_HEIGHT);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();

    act(() => growContent(viewport, 500));
    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
  });

  it("StrictMode でも、hydration の前に動かされた位置を保つ", () => {
    supportInitialTarget();

    const { viewport } = hydrateAt(
      250,
      <StrictMode>
        <Fixture />
      </StrictMode>,
    );

    expect(viewport.scrollTop).toBe(250);
  });

  it("末尾とみなす範囲が変わっても、hydration の前に動かされた位置を保つ", () => {
    supportInitialTarget();
    const { viewport, rerender } = hydrateAt(250, <Fixture scrollEdgeThreshold={8} />);

    rerender(<Fixture scrollEdgeThreshold={16} />);

    expect(viewport.scrollTop).toBe(250);
  });

  it("最初に映す位置の指定を持たないブラウザーでは、hydration の前の位置によらず末尾へ移す", () => {
    const prototype = CSSStyleProperties.prototype;
    const property = "scrollInitialTarget";
    const descriptor = Object.getOwnPropertyDescriptor(prototype, property);

    if (descriptor !== undefined) {
      Reflect.deleteProperty(prototype, property);
      onTestFinished(() => {
        Object.defineProperty(prototype, property, descriptor);
      });
    }

    const { viewport } = hydrateAt(250);

    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - VIEWPORT_HEIGHT);
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("位置を保った枠が作り直されたら、末尾を映して追従する", () => {
    supportInitialTarget();
    const { viewport: former, rerender } = hydrateAt(250, <Fixture viewportKey="前" />);
    expect(former.scrollTop).toBe(250);

    rerender(<Fixture viewportKey="後" />);
    const viewport = getViewport();
    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - VIEWPORT_HEIGHT);

    act(() => growContent(viewport, 500));
    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
    expect(screen.queryByRole("button", { name: "最新へ移動" })).not.toBeInTheDocument();
  });

  it("位置を保った枠が隠れて戻ったら、末尾を映して追従する", () => {
    supportInitialTarget();
    const { viewport, rerender } = hydrateAt(
      250,
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );
    expect(viewport.scrollTop).toBe(250);

    rerender(
      <Activity mode="hidden">
        <Fixture />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <Fixture />
      </Activity>,
    );
    expect(viewport.scrollTop).toBe(CONTENT_HEIGHT - VIEWPORT_HEIGHT);

    act(() => growContent(viewport, 500));
    expect(viewport.scrollTop).toBe(maxScrollTop(viewport));
  });

  it("最初に映す位置の指定を持つブラウザーでも、hydration の後に現れた枠は末尾へ移す", () => {
    supportInitialTarget();
    const container = placeServerHtml(<MessageScroller />);
    const { rerender } = render(<MessageScroller />, { container, hydrate: true });

    rerender(
      <MessageScroller>
        <MessageScrollerViewport aria-label="やり取り" />
      </MessageScroller>,
    );

    expect(getViewport().scrollTop).toBe(CONTENT_HEIGHT - VIEWPORT_HEIGHT);
  });
});

describe("MessageScrollerViewport", () => {
  it("スクロールする枠として slot を持つ要素を、名前つきで描画する", () => {
    render(<Fixture />);

    expect(screen.getByRole("region", { name: "やり取り" })).toHaveAttribute(
      "data-slot",
      "message-scroller-viewport",
    );
  });

  it("枠の最後に、一覧の外で、最初に映す位置の印を置く", () => {
    render(<Fixture />);

    const target = getViewport().lastElementChild;

    expect(target).toHaveClass("[scroll-initial-target:nearest]");
    expect(target).toBeEmptyDOMElement();
    expect(target?.previousElementSibling).toHaveAttribute("data-slot", "message-scroller-content");
  });
});

describe("MessageScrollerContent", () => {
  it("やり取りの本体として slot を持つ要素を描画する", () => {
    const { container } = render(<Fixture />);

    expect(container.querySelector('[data-slot="message-scroller-content"]')).not.toBeNull();
  });
});

describe("MessageScrollerLog", () => {
  it("1 件も無い間も、追加だけを読み上げる log として置く", () => {
    render(<MessageScrollerLog />);

    const log = screen.getByRole("log");

    expect(log).toBeEmptyDOMElement();
    expect(log).toHaveAttribute("aria-relevant", "additions");
  });
});

describe("MessageScrollerButton", () => {
  it("末尾に居る間は最新へ戻る操作を描画しない", () => {
    const { container } = render(<Fixture />);

    expect(container.querySelector('[data-slot="message-scroller-button"]')).toBeNull();
  });
});
