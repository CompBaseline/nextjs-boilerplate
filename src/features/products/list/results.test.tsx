// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { makeDynamicHangingPromise } from "next/dist/server/dynamic-rendering-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { CursorPage } from "@/model/pagination";
import type { ProductListItem } from "@/model/product/product";
import { toProductId } from "@/model/product/product";

const { fetchProductListPage, getProductListPage, getProductCount, warn } = vi.hoisted(() => ({
  fetchProductListPage: vi.fn(),
  getProductListPage: vi.fn(),
  getProductCount: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/adapters/server/api/products", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/products")>()),
  getProductListPage,
  getProductCount,
}));
vi.mock("@/adapters/client/api/products", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/client/api/products")>()),
  fetchProductListPage,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger: () => ({ warn }),
}));

import { ProductListResults } from "./results";

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

type IntersectionCallback = (entries: readonly { isIntersecting: boolean }[]) => void;

/** 一覧の末尾が見えている状態。見張り始めると、見えたことを 1 回知らせる。 */
class VisibleEndObserverStub {
  private readonly callback: IntersectionCallback;

  constructor(callback: IntersectionCallback) {
    this.callback = callback;
  }

  observe() {
    queueMicrotask(() => act(() => this.callback([{ isIntersecting: true }])));
  }

  disconnect() {}
}

function itemOf(overrides: Partial<ProductListItem> = {}): ProductListItem {
  return {
    id: toProductId("0195f0c2-0000-7000-8000-000000000001"),
    name: "ワイヤレスイヤホン",
    price: "19.99",
    quantity: 12,
    categoryName: "オーディオ",
    statusName: "公開",
    imageUrl: null,
    ...overrides,
  };
}

function pageOf(
  items: readonly ProductListItem[],
  nextCursor: string | null = null,
): CursorPage<ProductListItem> {
  return { items, nextCursor };
}

beforeEach(() => {
  warn.mockReset();
  fetchProductListPage.mockReset();
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
  getProductListPage.mockReset().mockResolvedValue(pageOf([itemOf()]));
  getProductCount.mockReset().mockResolvedValue(10);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("ProductListResults", () => {
  it("取得した商品を並べる", async () => {
    render(await ProductListResults({ query: {}, selection: {} }));

    expect(screen.getByRole("link", { name: "ワイヤレスイヤホン" })).toBeVisible();
  });

  it("一致する総数と読み込み済みの件数を添える", async () => {
    render(await ProductListResults({ query: {}, selection: {} }));

    expect(screen.getByText("全 10 件中 1 件を表示中")).toBeVisible();
  });

  it("一覧と件数へ同じ取得条件を渡す", async () => {
    const query = { keyword: "イヤホン", first: 24 };

    render(await ProductListResults({ query, selection: {} }));

    expect(getProductListPage).toHaveBeenCalledWith(query);
    expect(getProductCount).toHaveBeenCalledWith(query);
  });

  it("一覧と件数の取得をそれぞれ 1 回呼ぶ", async () => {
    render(await ProductListResults({ query: {}, selection: {} }));

    expect(getProductListPage).toHaveBeenCalledTimes(1);
    expect(getProductCount).toHaveBeenCalledTimes(1);
  });

  it("件数が取れなくても一覧は出し、総数だけを落とす", async () => {
    getProductCount.mockRejectedValue(new Error("count unavailable"));

    render(await ProductListResults({ query: {}, selection: {} }));

    expect(screen.getByRole("link", { name: "ワイヤレスイヤホン" })).toBeVisible();
    expect(screen.getByText("1 件を表示中")).toBeVisible();
  });

  it("件数を読めなかったことを、原因を添えて警告として記録する", async () => {
    getProductCount.mockRejectedValue(new Error("count unavailable"));

    await ProductListResults({ query: {}, selection: {} });

    expect(warn).toHaveBeenCalledExactlyOnceWith("一覧の件数を読めませんでした", {
      cause: "Error: count unavailable",
    });
  });

  it("Next.js が取りやめた件数の取得は、記録せずに投げ直す", async () => {
    const calledOff = await makeDynamicHangingPromise(AbortSignal.abort(), "/", "fetch()").catch(
      (error: unknown) => error,
    );
    getProductCount.mockRejectedValue(calledOff);

    await expect(ProductListResults({ query: {}, selection: {} })).rejects.toBe(calledOff);
    expect(warn).not.toHaveBeenCalled();
  });

  it("件数の取りやめが先に届いても、後から届く一覧の失敗を先に伝える", async () => {
    const calledOff = await makeDynamicHangingPromise(AbortSignal.abort(), "/", "fetch()").catch(
      (error: unknown) => error,
    );
    const failure = new Error("list unavailable");
    const page = Promise.withResolvers<CursorPage<ProductListItem>>();
    getProductListPage.mockReturnValue(page.promise);
    getProductCount.mockRejectedValue(calledOff);

    const settled = vi.fn();
    const rendering = ProductListResults({ query: {}, selection: {} }).finally(settled);
    const expectation = expect(rendering).rejects.toBe(failure);
    await new Promise((resolve) => setTimeout(resolve));
    expect(settled).not.toHaveBeenCalled();
    page.reject(failure);

    await expectation;
    expect(warn).not.toHaveBeenCalled();
  });

  it("一覧の取りやめが先に届いても、後から届く件数の失敗を記録に残す", async () => {
    const calledOff = await makeDynamicHangingPromise(AbortSignal.abort(), "/", "fetch()").catch(
      (error: unknown) => error,
    );
    const count = Promise.withResolvers<number>();
    getProductListPage.mockRejectedValue(calledOff);
    getProductCount.mockReturnValue(count.promise);

    await expect(ProductListResults({ query: {}, selection: {} })).rejects.toBe(calledOff);
    count.reject(new Error("count unavailable"));

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledExactlyOnceWith("一覧の件数を読めませんでした", {
        cause: "Error: count unavailable",
      }),
    );
  });

  it("一覧そのものが取れなければ失敗を通す", async () => {
    getProductListPage.mockRejectedValue(new Error("list unavailable"));

    await expect(ProductListResults({ query: {}, selection: {} })).rejects.toThrow(
      "list unavailable",
    );
  });

  it("カーソルと取得件数を含む条件でも商品を表示する", async () => {
    render(
      await ProductListResults({
        query: {},
        selection: { keyword: "イヤホン", after: "cursor-1", first: "48" },
      }),
    );

    expect(screen.getByRole("link", { name: "ワイヤレスイヤホン" })).toBeVisible();
  });

  it("続きは、URL に載る位置ではなく、いまの一覧の続きから取る", async () => {
    vi.stubGlobal("IntersectionObserver", VisibleEndObserverStub);
    getProductListPage.mockResolvedValue(pageOf([itemOf()], "cursor-2"));
    fetchProductListPage.mockResolvedValue(pageOf([]));

    render(
      await ProductListResults({
        query: {},
        selection: { keyword: "イヤホン", after: "cursor-1", first: "48" },
      }),
    );

    await vi.waitFor(() => expect(fetchProductListPage).toHaveBeenCalledOnce());
    expect(String(fetchProductListPage.mock.calls[0]?.[0])).toBe(
      new URLSearchParams({ keyword: "イヤホン", first: "24", after: "cursor-2" }).toString(),
    );
  });

  it("取り直した一覧の中身が変わっていたら、読み進めた分を残さない", async () => {
    vi.stubGlobal("IntersectionObserver", VisibleEndObserverStub);
    getProductListPage.mockResolvedValueOnce(pageOf([itemOf()], "cursor-1"));
    fetchProductListPage.mockResolvedValue(
      pageOf([
        itemOf({
          id: toProductId("0195f0c2-0000-7000-8000-000000000002"),
          name: "読み進めた商品",
        }),
      ]),
    );
    const { rerender } = render(await ProductListResults({ query: {}, selection: {} }));
    expect(await screen.findByRole("link", { name: "読み進めた商品" })).toBeVisible();

    getProductListPage.mockResolvedValueOnce(pageOf([itemOf({ name: "改名したイヤホン" })]));
    rerender(await ProductListResults({ query: {}, selection: {} }));

    expect(screen.getByRole("link", { name: "改名したイヤホン" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "読み進めた商品" })).not.toBeInTheDocument();
  });

  it("条件に合う商品が無ければ次にすべきことを示す", async () => {
    getProductListPage.mockResolvedValue(pageOf([]));
    getProductCount.mockResolvedValue(0);

    render(await ProductListResults({ query: {}, selection: {} }));

    expect(screen.getByText("条件に合う商品がありません")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(await ProductListResults({ query: {}, selection: {} }));

    expect((await axe(container)).violations).toEqual([]);
  });
});
