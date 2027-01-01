"use client";

import { useLoadMoreFocus } from "@/components/app-starter/load-more/use-load-more-focus";
import { useScreenRestarts } from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import type { CursorPage } from "@/model/pagination";
import type { ProductListItem } from "@/model/product/product";

import {
  COUNT_KEY,
  PRODUCT_LIST_PATH,
  type ProductListSelection,
} from "../../../facade/list-url/list-url";

import { useInfiniteProducts } from "../../use-infinite-products";
import { ProductLoadMoreList } from "../load-more-list/load-more-list";

const OWN_KEYS = [COUNT_KEY];

/** `ProductInfiniteList` の props。 */
export type ProductInfiniteListProps = {
  /** Server Component が取得した最初のページ。 */
  initial: CursorPage<ProductListItem>;
  /** いま効いている検索条件。続きの取得へそのまま渡す。 */
  query: ProductListSelection;
  /** 条件に一致する総数。分からなければ省く。 */
  total?: number;
};

/**
 * 読み進めた分を持つ一覧。
 *
 * @param props - {@link ProductInfiniteList} と同じ
 */
function LoadedProducts({ initial, query, total }: ProductInfiniteListProps) {
  const { items, loadMore, sentinelRef } = useInfiniteProducts(initial, query);
  const focus = useLoadMoreFocus({ state: loadMore, count: items.length, sentinelRef });

  return (
    <ProductLoadMoreList
      items={items}
      countRef={focus.countRef}
      listRef={focus.listRef}
      loadMore={focus.state}
      sentinelRef={sentinelRef}
      total={total}
    />
  );
}

/**
 * 読み進められる商品の一覧。
 *
 * @remarks
 * 見た目は {@link ProductLoadMoreList} が、取得と末尾到達の検知は `useInfiniteProducts` が持ちます。
 * いまの画面を開き直すと、読み進めた分を捨てて最初のページから始めます。
 *
 * @param props - 最初のページと、続きの取得に渡す条件
 */
export function ProductInfiniteList(props: ProductInfiniteListProps) {
  const restarts = useScreenRestarts(PRODUCT_LIST_PATH, OWN_KEYS);

  return <LoadedProducts key={restarts} {...props} />;
}
