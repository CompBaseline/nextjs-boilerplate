// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, startTransition, use, useCallback, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";

import type { AddToCartState } from "@/features/cart/facade/add-to-cart/form-state";
import type { ProductCategory } from "@/model/product/product";
import { toProductCategoryId } from "@/model/product/product";

const { getProductCategories } = vi.hoisted(() => ({
  getProductCategories:
    vi.fn<typeof import("@/adapters/server/api/product-masters").getProductCategories>(),
}));
const { ProductListResults } = vi.hoisted(() => ({
  ProductListResults: vi.fn((): ReactNode => <p>一覧と件数</p>),
}));
const { addToCartAction } = vi.hoisted(() => ({ addToCartAction: vi.fn() }));

vi.mock("@/adapters/server/api/product-masters", () => ({ getProductCategories }));
vi.mock("./results", () => ({ ProductListResults }));
vi.mock("@/features/cart/facade/add-to-cart/add-to-cart", () => ({ addToCartAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/adapters/client/api/products", () => ({ fetchProductCount: vi.fn(async () => 0) }));

import { AddToCartButton } from "@/features/cart/facade/add-to-cart/add-to-cart-button";
import { ProductListPageContent } from "./page-content";

const FAILED: AddToCartState = {
  status: "error",
  formError: "いまは追加できません。",
  sentBy: {
    viewer: "guest",
    viewedAs: "guest",
    attempt: null,
    pair: "x",
    renderId: "render-1",
    startsHidden: true,
  },
};

const CATEGORIES: readonly ProductCategory[] = [
  { id: toProductCategoryId("0195f0c2-0000-7000-8000-0000000000c1"), name: "オーディオ", code: 10 },
  {
    id: toProductCategoryId("0195f0c2-0000-7000-8000-0000000000c2"),
    name: "ウェアラブル",
    code: 20,
  },
];

/** 読み終わらない一覧。 */
function UnfinishedList({ reading }: { reading: Promise<ReactNode> }) {
  return use(reading);
}

/** 続きを読み足せる一覧。最初のページは、どの条件でも同じ。 */
function GrowingList() {
  const [isGrown, setGrown] = useState(false);
  const grow = useCallback(() => setGrown(true), []);

  return (
    <>
      <p>最初のページ</p>
      {isGrown ? <p>読み足した分</p> : null}
      <button onClick={grow} type="button">
        続きを読む
      </button>
    </>
  );
}

beforeEach(() => {
  getProductCategories.mockReset().mockResolvedValue(CATEGORIES);
  ProductListResults.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ProductListPageContent", () => {
  it("条件で変わらない分類を絞り込みへ並べる", async () => {
    render(await ProductListPageContent({ searchParams: {} }));

    expect(screen.getAllByRole("group", { name: "カテゴリ" })[0]).toBeInTheDocument();
    expect(screen.getAllByLabelText("オーディオ")[0]).toBeInTheDocument();
  });

  it("分類の選択肢の値に、マスタの番号を使う", async () => {
    render(await ProductListPageContent({ searchParams: { categoryCodes: "20" } }));

    expect(screen.getAllByLabelText("オーディオ")[0]).toHaveAttribute("value", "10");
    expect(screen.getAllByLabelText("ウェアラブル")[0]).toBeChecked();
    expect(screen.getAllByLabelText("オーディオ")[0]).not.toBeChecked();
  });

  it("条件で変わるものを待機表示の境界の内側へ置く", async () => {
    render(await ProductListPageContent({ searchParams: {} }));

    expect(await screen.findByText("一覧と件数")).toBeVisible();
  });

  it("条件が変わったら、次の一覧が届く前に、前の一覧を待機表示へ替える", async () => {
    const { rerender } = render(await ProductListPageContent({ searchParams: {} }));
    expect(screen.getByText("一覧と件数")).toBeVisible();

    ProductListResults.mockReturnValue(
      <UnfinishedList reading={Promise.withResolvers<ReactNode>().promise} />,
    );
    const next = await ProductListPageContent({ searchParams: { keyword: "鞄" } });
    await act(async () => startTransition(() => rerender(next)));

    expect(screen.queryByText("一覧と件数")).not.toBeInTheDocument();
  });

  it("条件が変わったら、最初のページが同じでも、読み足した分を残さない", async () => {
    ProductListResults.mockReturnValue(<GrowingList />);
    const { rerender } = render(await ProductListPageContent({ searchParams: {} }));
    await userEvent.click(screen.getByRole("button", { name: "続きを読む" }));
    expect(screen.getByText("読み足した分")).toBeVisible();

    rerender(await ProductListPageContent({ searchParams: { keyword: "鞄" } }));

    expect(screen.getByText("最初のページ")).toBeVisible();
    expect(screen.queryByText("読み足した分")).not.toBeInTheDocument();
  });

  it("URL の条件を契約に照らして取得条件へ渡す", async () => {
    render(await ProductListPageContent({ searchParams: { keyword: "イヤホン", first: "20" } }));

    expect(ProductListResults).toHaveBeenCalledWith(
      expect.objectContaining({
        query: expect.objectContaining({ keyword: "イヤホン", first: 20 }),
      }),
      undefined,
    );
  });

  it("件数の指定が無ければ 1 度に読み込む件数を補う", async () => {
    render(await ProductListPageContent({ searchParams: {} }));

    expect(ProductListResults).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ first: 24 }) }),
      undefined,
    );
  });

  it.each(["0", "999", "abc"])(
    "読めない件数 %s は無視し、ほかの条件は効かせたまま最初の件数で開く",
    async (first) => {
      render(await ProductListPageContent({ searchParams: { keyword: "イヤホン", first } }));

      expect(ProductListResults).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({ keyword: "イヤホン", first: 24 }),
          selection: expect.objectContaining({ keyword: "イヤホン" }),
        }),
        undefined,
      );
    },
  );

  it("件数とほかの条件がどちらも読めなければ、ほかの条件だけを案内に出す", async () => {
    render(await ProductListPageContent({ searchParams: { minPrice: "やすい", first: "0" } }));

    expect(screen.getByText("確認する条件: 価格の下限")).toBeVisible();
    expect(ProductListResults).not.toHaveBeenCalled();
  });

  it("検索欄に現在のキーワードを引き継ぐ", async () => {
    render(await ProductListPageContent({ searchParams: { keyword: "イヤホン" } }));

    expect(screen.getByRole("searchbox", { name: "商品名・説明で探す" })).toHaveValue("イヤホン");
  });

  it("明示された並び順を選択済みにする", async () => {
    render(await ProductListPageContent({ searchParams: { sort: "publishedAt" } }));

    expect(screen.getByRole("option", { name: "古い順", selected: true })).toBeInTheDocument();
  });

  it("既定の並び順は選択肢の「指定なし」へ寄せる", async () => {
    render(await ProductListPageContent({ searchParams: { sort: "-publishedAt" } }));

    expect(screen.getByRole("option", { name: "新着順", selected: true })).toBeInTheDocument();
  });

  it("契約を外れた条件では一覧の代わりに案内を出す", async () => {
    render(await ProductListPageContent({ searchParams: { sort: "-price" } }));

    expect(screen.getByText("この条件では商品を表示できません")).toBeVisible();
    expect(screen.getByText("確認する条件: 並び替え")).toBeVisible();
  });

  it("契約を外れた条件では取得へ進まない", async () => {
    render(await ProductListPageContent({ searchParams: { categoryCodes: "オーディオ" } }));

    expect(ProductListResults).not.toHaveBeenCalled();
    expect(screen.queryByRole("searchbox", { name: "商品名・説明で探す" })).not.toBeInTheDocument();
  });

  it("契約を外れた条件の呼び名を、画面上の言葉へ直して出す", async () => {
    render(await ProductListPageContent({ searchParams: { minPrice: "やすい" } }));

    expect(screen.getByText("確認する条件: 価格の下限")).toBeVisible();
  });

  it("条件を変えた後に届いたカートへの追加の失敗を、商品名を添えて一覧の上に出す", async () => {
    const { promise, resolve } = Promise.withResolvers<AddToCartState>();
    onTestFinished(() => resolve({ status: "success", value: undefined }));
    addToCartAction.mockReturnValue(promise);
    ProductListResults.mockReturnValueOnce(
      <AddToCartButton placement="list" productId="p-1" productName="イヤホン" stockQuantity={3} />,
    );
    const { rerender } = render(await ProductListPageContent({ searchParams: {} }));

    await userEvent.click(await screen.findByRole("button", { name: "カートに追加" }));
    rerender(await ProductListPageContent({ searchParams: { keyword: "鞄" } }));
    await act(async () => resolve(FAILED));

    expect(screen.getByRole("alert")).toHaveTextContent("イヤホン をカートに追加できませんでした");

    rerender(await ProductListPageContent({ searchParams: { keyword: "靴" } }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(await ProductListPageContent({ searchParams: {} }));

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
