"use client";

import { useLoadMoreFocus } from "@/components/app-starter/load-more/use-load-more-focus";
import { useScreenRestarts } from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import type { CursorPage } from "@/model/pagination";
import type { PurchaseHistoryEntry } from "@/model/purchase/purchase";
import type { TimeWindow } from "@/model/time-window";

import { PURCHASE_HISTORY_PATH, purchaseDetailPath } from "../../../facade/paths/paths";
import { useInfinitePurchases } from "../../use-infinite-purchases";
import { PurchaseLoadMoreList } from "../purchase-list/purchase-list";

/** `PurchaseInfiniteList` の props。 */
export type PurchaseInfiniteListProps = {
  /** Server Component が取得した最初のページ。 */
  initial: CursorPage<PurchaseHistoryEntry>;
  /** いま効いている期間の区間。続きの取得へそのまま渡す。 */
  window: TimeWindow;
  /** 1 度に読み込む件数。 */
  pageSize: number;
};

/**
 * 読み進めた分を持つ購入履歴。
 *
 * @param props - {@link PurchaseInfiniteList} と同じ
 */
function LoadedPurchases({ initial, window, pageSize }: PurchaseInfiniteListProps) {
  const { items, loadMore, sentinelRef } = useInfinitePurchases(initial, window, pageSize);
  const focus = useLoadMoreFocus({ state: loadMore, count: items.length, sentinelRef });

  return (
    <PurchaseLoadMoreList
      entries={items.map((purchase) => ({ purchase, href: purchaseDetailPath(purchase.code) }))}
      countRef={focus.countRef}
      listRef={focus.listRef}
      loadMore={focus.state}
      sentinelRef={sentinelRef}
    />
  );
}

/**
 * 読み進められる購入履歴。
 *
 * @remarks
 * 取得と見た目をつなぐだけです。見た目は {@link PurchaseLoadMoreList} が持ち、取得と末尾到達の
 * 検知は `useInfinitePurchases` が持ちます。
 *
 * 詳細への行き先をここで組みます。ルートを知っているのはこの feature で、行の側は渡された
 * 行き先を描くだけです。
 *
 * いまの画面を開き直すと、読み進めた分を捨てて最初のページから始めます。
 *
 * @param props - 最初のページ
 * @see Storybook `Features/Purchases/History/InfiniteList`
 */
export function PurchaseInfiniteList(props: PurchaseInfiniteListProps) {
  const restarts = useScreenRestarts(PURCHASE_HISTORY_PATH);

  return <LoadedPurchases key={restarts} {...props} />;
}
