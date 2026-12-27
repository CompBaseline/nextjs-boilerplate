// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { startTransition } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { FILTER_KEY, type ProductListSelection } from "../../../facade/list-url/list-url";
import type { FilterOption } from "../../query";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { ProductFilterDraftProvider } from "../../filter-draft";
import { ProductActiveFilters } from "./active-filters";

const linkPush = vi.fn(() => Promise.resolve(true));

/** `Link` が自分で移動したことを観測するための router。 */
const LINK_ROUTER: NextRouter = {
  asPath: "/",
  back: vi.fn(),
  basePath: "",
  beforePopState: vi.fn(),
  events: { emit: vi.fn(), off: vi.fn(), on: vi.fn() },
  forward: vi.fn(),
  isFallback: false,
  isLocaleDomain: false,
  isPreview: false,
  isReady: true,
  pathname: "/",
  prefetch: () => Promise.resolve(),
  push: linkPush,
  query: {},
  reload: vi.fn(),
  replace: vi.fn(),
  route: "/",
};

const CATEGORIES: readonly FilterOption[] = [
  { value: "10", label: "オーディオ" },
  { value: "20", label: "ウェアラブル" },
];

const SELECTION: ProductListSelection = {
  [FILTER_KEY.CATEGORY]: ["10", "20"],
  [FILTER_KEY.KEYWORD]: "bag",
  [FILTER_KEY.SORT]: "publishedAt",
};

/**
 * 条件の並びを、下書きの供給の中で描画する。
 *
 * @param selection - いま一覧に効いている条件。
 * @returns 描画の結果。
 */
function renderFilters(selection: ProductListSelection = SELECTION) {
  return render(
    <RouterContext value={LINK_ROUTER}>
      <ProductFilterDraftProvider selection={selection}>
        <ProductActiveFilters categories={CATEGORIES} selection={selection} />
      </ProductFilterDraftProvider>
    </RouterContext>,
  );
}

/**
 * 条件を外す link を取得する。
 *
 * @param condition - 「条件の名前: 値」の形の表示。
 * @returns 外す link。
 */
function removeLink(condition: string): HTMLElement {
  return screen.getByRole("link", { name: `${condition} を解除` });
}

beforeEach(() => {
  push.mockReset();
  linkPush.mockClear();
});

describe("ProductActiveFilters", () => {
  it("外す操作を、その条件だけを外した URL への link にする", () => {
    renderFilters();

    expect(removeLink("カテゴリ: オーディオ")).toHaveAttribute(
      "href",
      "/products?categoryCodes=20&keyword=bag&sort=publishedAt",
    );
  });

  it("外すと、その条件だけを外した一覧へ 1 回だけ移る", async () => {
    renderFilters();

    await userEvent.click(removeLink("キーワード: bag"));

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(
      "/products?categoryCodes=10&categoryCodes=20&sort=publishedAt",
    );
    expect(linkPush).not.toHaveBeenCalled();
  });

  it("応答を待つあいだに続けて外すと、先に外した条件も外れたままにする", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    push.mockImplementation(() => {
      startTransition(() => promise);
    });
    renderFilters();

    await userEvent.click(removeLink("カテゴリ: オーディオ"));

    expect(removeLink("キーワード: bag")).toHaveAttribute(
      "href",
      "/products?categoryCodes=20&sort=publishedAt",
    );

    await userEvent.click(removeLink("キーワード: bag"));

    expect(push).toHaveBeenLastCalledWith("/products?categoryCodes=20&sort=publishedAt");

    await act(async () => resolve());
  });

  it("応答を待つあいだに同じ条件をもう一度外しても、移り直さない", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    push.mockImplementation(() => {
      startTransition(() => promise);
    });
    renderFilters();

    await userEvent.click(removeLink("キーワード: bag"));
    await userEvent.click(removeLink("キーワード: bag"));

    expect(push).toHaveBeenCalledTimes(1);

    await act(async () => resolve());
  });

  it("別のタブで開く操作では、いまの一覧を動かさない", () => {
    renderFilters();

    fireEvent.click(removeLink("キーワード: bag"), { metaKey: true });

    expect(push).not.toHaveBeenCalled();
  });

  it("まとめて外すと、並びも含めて何も指定しない一覧へ移る", async () => {
    renderFilters();

    await userEvent.click(screen.getByRole("link", { name: "条件をすべて解除" }));

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/products");
  });

  it("条件が 1 件なら、まとめて外す操作を出さない", () => {
    renderFilters({ [FILTER_KEY.KEYWORD]: "bag" });

    expect(removeLink("キーワード: bag")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "条件をすべて解除" })).not.toBeInTheDocument();
  });

  it("条件が無くても、条件の並びは残す", () => {
    renderFilters({});

    expect(screen.getByRole("list", { name: "適用中の条件" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderFilters();

    expect((await axe(container)).violations).toEqual([]);
  });
});
