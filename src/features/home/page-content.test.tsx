// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { makeDynamicHangingPromise } from "next/dist/server/dynamic-rendering-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import type { CursorPage } from "@/model/pagination";
import type { ProductListItem, ProductRankingEntry } from "@/model/product/product";
import { toProductId } from "@/model/product/product";

const { getProductListPage, getProductRanking, warn } = vi.hoisted(() => ({
  getProductListPage: vi.fn(),
  getProductRanking: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("@/adapters/server/api/products", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/products")>()),
  getProductListPage,
  getProductRanking,
}));
vi.mock("@/logging/logging.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/logging/logging.server")>()),
  getLogger: () => ({ warn }),
}));

import { HomePageContent } from "./page-content";

const ITEM: ProductListItem = {
  id: toProductId("0195f0c2-0000-7000-8000-000000000001"),
  name: "ワイヤレスイヤホン",
  price: "19.99",
  quantity: 12,
  categoryName: "オーディオ",
  statusName: "公開",
  imageUrl: null,
};

const PAGE: CursorPage<ProductListItem> = { items: [ITEM], nextCursor: null };

const ENTRY: ProductRankingEntry = {
  productId: toProductId("0195f0c2-0000-7000-8000-000000000002"),
  name: "スマートウォッチ",
  price: "129.00",
  soldQuantity: 96,
};

beforeEach(() => {
  warn.mockReset();
  getProductListPage.mockReset().mockResolvedValue(PAGE);
  getProductRanking.mockReset().mockResolvedValue([ENTRY]);
});

describe("HomePageContent", () => {
  it("2 系統を並べて描く", async () => {
    render(await HomePageContent());

    expect(screen.getByText("ワイヤレスイヤホン")).toBeVisible();
    expect(screen.getByText("スマートウォッチ")).toBeVisible();
  });

  it("新着を公開日時の新しい順で 8 件取る", async () => {
    render(await HomePageContent());

    expect(getProductListPage).toHaveBeenCalledExactlyOnceWith({ first: 8, sort: "-publishedAt" });
  });

  it("売れ筋を上位 5 件で取る", async () => {
    render(await HomePageContent());

    expect(getProductRanking).toHaveBeenCalledExactlyOnceWith({ limit: 5 });
  });

  it("2 系統を直列にせず、どちらも解決を待たずに始める", async () => {
    const started = new Set<string>();
    const release: (() => void)[] = [];
    const held = <T,>(name: string, value: T) =>
      vi.fn(() => {
        started.add(name);

        // 解決を保留したまま返す。直列なら 1 つ目が解決するまで 2 つ目が呼ばれない。
        return new Promise<T>((resolve) => {
          release.push(() => resolve(value));
        });
      });

    getProductListPage.mockImplementation(held("newArrivals", PAGE));
    getProductRanking.mockImplementation(held("ranking", [ENTRY]));

    const rendering = HomePageContent();

    await vi.waitFor(() => {
      expect(started).toEqual(new Set(["newArrivals", "ranking"]));
    });

    for (const resolve of release) {
      resolve();
    }

    render(await rendering);

    expect(screen.getByText("ワイヤレスイヤホン")).toBeVisible();
  });

  it("ランキングが落ちても残りを描く", async () => {
    getProductRanking.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    render(await HomePageContent());

    expect(screen.getByText("売れ筋ランキングを表示できませんでした")).toBeVisible();
    expect(screen.getByText("ワイヤレスイヤホン")).toBeVisible();
  });

  it("新着が落ちても残りを描く", async () => {
    getProductListPage.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    render(await HomePageContent());

    expect(screen.getByText("新着商品を表示できませんでした")).toBeVisible();
    expect(screen.getByText("スマートウォッチ")).toBeVisible();
  });

  it("落ちた系統の文言を分類から引く", async () => {
    getProductRanking.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    render(await HomePageContent());

    expect(
      screen.getByText("現在サービスを利用できません。しばらくしてから再試行してください。"),
    ).toBeVisible();
  });

  it("分類の無い失敗を internal の文言へ寄せる", async () => {
    getProductRanking.mockRejectedValue(new Error("生の失敗"));

    render(await HomePageContent());

    expect(screen.getByText("問題が発生しました。時間をおいて再試行してください。")).toBeVisible();
  });

  it("すべて落ちても画面ごと失敗にしない", async () => {
    const failure = createAppError(ErrorKind.UNAVAILABLE);

    getProductListPage.mockRejectedValue(failure);
    getProductRanking.mockRejectedValue(failure);

    render(await HomePageContent());

    expect(screen.getByText("新着商品を表示できませんでした")).toBeVisible();
    expect(screen.getByText("売れ筋ランキングを表示できませんでした")).toBeVisible();
  });

  it("読めなかった系統を、原因を添えて警告として記録する", async () => {
    getProductRanking.mockRejectedValue(new Error("生の失敗"));

    await HomePageContent();

    expect(warn).toHaveBeenCalledExactlyOnceWith("トップの節を読めませんでした", {
      section: "ranking",
      cause: "Error: 生の失敗",
    });
  });

  it.each([
    { name: "新着", fetchSection: getProductListPage },
    { name: "ランキング", fetchSection: getProductRanking },
  ])("Next.js が取りやめた$nameの取得は、記録せずに投げ直す", async ({ fetchSection }) => {
    const calledOff = await makeDynamicHangingPromise(AbortSignal.abort(), "/", "fetch()").catch(
      (error: unknown) => error,
    );
    fetchSection.mockRejectedValue(calledOff);

    await expect(HomePageContent()).rejects.toBe(calledOff);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    { calledOffName: "新着", failedName: "ランキング", section: "ranking" },
    { calledOffName: "ランキング", failedName: "新着", section: "new-arrivals" },
  ])(
    "$calledOffNameの取りやめと同時でも、$failedNameの普通の失敗は記録に残す",
    async ({ section }) => {
      const calledOff = await makeDynamicHangingPromise(AbortSignal.abort(), "/", "fetch()").catch(
        (error: unknown) => error,
      );
      const failure = new Error("生の失敗");
      getProductListPage.mockRejectedValue(section === "new-arrivals" ? failure : calledOff);
      getProductRanking.mockRejectedValue(section === "ranking" ? failure : calledOff);

      await expect(HomePageContent()).rejects.toBe(calledOff);
      expect(warn).toHaveBeenCalledExactlyOnceWith("トップの節を読めませんでした", {
        section,
        cause: "Error: 生の失敗",
      });
    },
  );

  it("a11y 違反を持たない", async () => {
    const { container } = render(await HomePageContent());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
