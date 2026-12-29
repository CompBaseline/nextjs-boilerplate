"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { fetchProductListPage, PRODUCT_LIST_MAX_ITEMS } from "@/adapters/client/api/products";
import { useOnVisible } from "@/capabilities/use-on-visible";
import type { LoadMoreState } from "@/components/app-starter/load-more/load-more.definition";
import { restartsOf } from "@/components/design-system/navigation/screen-link/use-screen-restarts";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { appendCursorPage, type CursorPage } from "@/model/pagination";
import type { ProductListItem } from "@/model/product/product";
import {
  COUNT_KEY,
  CURSOR_KEY,
  PRODUCT_LIST_PATH,
  type ProductListSelection,
  toProductListSearchParams,
} from "../facade/list-url/list-url";
import { PRODUCT_PAGE_SIZE } from "./page-size";

/** 末尾に近づいたと見なす距離。画面に入り切る前に読み始めて、待たせる時間を短くする。 */
const PREFETCH_MARGIN = "400px";

/** 続きの取得が今どこに居るか。終端かどうかは読み込んだページが決めるため含めない。 */
type FetchPhase = "idle" | "loading" | "failed";

/** 読み進めた一覧の状態と、続きを読む手段。 */
export type InfiniteProducts = {
  /** 読み込み済みのすべての商品。 */
  readonly items: readonly ProductListItem[];
  /** 続きの読み込みの状態。読み直す操作は失敗したときだけ載る。 */
  readonly loadMore: LoadMoreState;
  /** 一覧の末尾に置く目印。ここが見えたら続きを読む。 */
  readonly sentinelRef: RefObject<HTMLDivElement | null>;
};

/**
 * 一覧を読み進める。
 *
 * @remarks
 * 初回ページは受け取るだけで取得しません。取得するのは Server Component であり、この hook が
 * 担うのは 2 ページ目以降だけです。
 *
 * 読み進めた件数を URL へ書き戻します（理由は [README](../README.md#operations)）。履歴を積まずに
 * 現在の項目を差し替えるので、戻る操作は一覧より前の画面へ抜けます。
 *
 * @param initial - Server Component が取得した最初のページ
 * @param query - いま効いている検索条件。続きの取得にそのまま渡す
 * @returns 読み進めた一覧の状態と、続きを読む手段
 */
export function useInfiniteProducts(
  initial: CursorPage<ProductListItem>,
  query: ProductListSelection,
): InfiniteProducts {
  const [page, setPage] = useState(initial);
  const [initialCount] = useState(initial.items.length);
  const [restarts] = useState(() => restartsOf(PRODUCT_LIST_PATH));
  const [phase, setPhase] = useState<FetchPhase>("idle");
  const abortRef = useRef<AbortController | null>(null);

  const loadMore = useCallback(() => {
    const cursor = page.nextCursor;

    if (cursor === null || phase === "loading") {
      return;
    }

    const controller = new AbortController();

    abortRef.current?.abort();
    abortRef.current = controller;
    setPhase("loading");

    const params = toProductListSearchParams(query);

    // 件数を明示する。条件から落としてあるので、渡さないと契約の既定値になり、初回と
    // 2 ページ目以降で 1 度に増える量が変わる。
    params.set(COUNT_KEY, String(PRODUCT_PAGE_SIZE));
    params.set(CURSOR_KEY, cursor);

    fetchProductListPage(params, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) {
          return;
        }

        setPage((loaded) => appendCursorPage(loaded, next));
        setPhase("idle");
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPhase("failed");
        }
      });
  }, [page.nextCursor, phase, query]);

  // 画面を離れても state は残り得る。取得中のまま残すと、戻ったときに続きを取りに行けない。
  useEffect(
    () => () => {
      abortRef.current?.abort();
      setPhase((current) => (current === "loading" ? "idle" : current));
    },
    [],
  );

  const sentinelRef = useOnVisible(loadMore, {
    next: page.nextCursor,
    rootMargin: PREFETCH_MARGIN,
  });

  const loadedCount = page.items.length;

  // 読み進めるまで書かない。この書き込みはルーターへ伝わらず、URL が食い違ったまま Server Action が
  // 画面を更新すると、履歴が 1 件増える。
  useEffect(() => {
    if (loadedCount <= initialCount) {
      return;
    }

    // 隠れていた画面が見えると、捨てられる前の一覧でも、ここがもう一度動く。古い件数は書かない。
    if (restarts !== restartsOf(PRODUCT_LIST_PATH)) {
      return;
    }

    const url = new URL(window.location.href);

    url.searchParams.set(COUNT_KEY, String(Math.min(loadedCount, PRODUCT_LIST_MAX_ITEMS)));
    overlayHistoryStore.rewrite(url);
  }, [initialCount, loadedCount, restarts]);

  if (page.nextCursor === null) {
    return { items: page.items, loadMore: { status: "exhausted" }, sentinelRef };
  }

  return {
    items: page.items,
    loadMore: phase === "failed" ? { status: "failed", onRetry: loadMore } : { status: phase },
    sentinelRef,
  };
}
