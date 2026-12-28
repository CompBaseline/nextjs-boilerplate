import { unstable_rethrow } from "next/navigation";
import {
  getProductListPage,
  getProductRanking,
  PRODUCT_SORT,
} from "@/adapters/server/api/products";
import { getDefaultErrorMeta, resolveErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { getLogger, reportQuietly } from "@/logging/logging.server";
import type { ProductListItem, ProductRankingEntry } from "@/model/product/product";
import { withScreenSpan } from "@/observability/render-span";
import { HomeView, type SectionState } from "./view";

const RANKING_LIMIT = 5;

/** 新着に載せる件数。段が最も多いときにちょうど 2 行になる。 */
const NEW_ARRIVAL_COUNT = 8;

/**
 * 1 系統の取得結果を、節が扱える形へ写す。
 *
 * @remarks
 * 表示する文言は分類から引きます（[仕様書](../../../docs/spec/route/shop/page.function.md#failure-semantics)）。
 *
 * @typeParam T - 取得が成功したときの値の型。
 * @param section - ログに残す系統名。
 * @param settled - `Promise.allSettled` が返した、1 系統ぶんの結果。
 * @returns 節が扱える形に写した状態。
 * @throws Next.js が取得を取りやめたとき
 */
function toSectionState<T>(section: string, settled: PromiseSettledResult<T>): SectionState<T> {
  if (settled.status === "fulfilled") {
    return { status: "ready", value: settled.value };
  }

  unstable_rethrow(settled.reason);
  reportQuietly(() =>
    getLogger().warn("トップの節を読めませんでした", {
      section,
      cause: String(settled.reason),
    }),
  );

  return {
    status: "failed",
    message: (resolveErrorMeta(settled.reason) ?? getDefaultErrorMeta(ErrorKind.INTERNAL)).message,
  };
}

/**
 * トップのうち、要求ごとに取る中身。
 *
 * @remarks
 * 2 系統を並行して取得し、`allSettled` で受けて 1 つの失敗が残りを捨てないようにします
 * （[仕様書](../../../docs/spec/route/shop/page.function.md#fetching)）。直列や `Promise.all` へ変えると崩れます。
 *
 * 分類はここに居ません。待たずに配れる側（[categories-content.tsx](./categories-content.tsx)）です。
 */
export const HomePageContent = withScreenSpan("features/home/page-content", async () => {
  const [newArrivals, ranking] = await Promise.allSettled([
    getProductListPage({ first: NEW_ARRIVAL_COUNT, sort: PRODUCT_SORT.NEWEST }).then(
      (page) => page.items,
    ),
    getProductRanking({ limit: RANKING_LIMIT }),
  ]);

  let newArrivalsState: SectionState<readonly ProductListItem[]>;
  let rankingState: SectionState<readonly ProductRankingEntry[]>;
  // 片方の取りやめで投げても、もう片方の失敗は記録する。
  try {
    newArrivalsState = toSectionState("new-arrivals", newArrivals);
  } finally {
    rankingState = toSectionState("ranking", ranking);
  }

  return <HomeView newArrivals={newArrivalsState} ranking={rankingState} />;
});
