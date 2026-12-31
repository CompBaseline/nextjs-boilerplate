"use client";

import { useRouter } from "next/navigation";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { fetchPurchaseHistoryPage } from "@/adapters/client/api/purchases";
import { useOnVisible } from "@/capabilities/use-on-visible";
import type { LoadMoreState } from "@/components/app-starter/load-more/load-more.definition";
import { usePersonalVisibility } from "@/components/personal-content";
import { useViewerValue } from "@/components/viewer-boundary";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { appendCursorPage, type CursorPage } from "@/model/pagination";
import type { PurchaseHistoryEntry } from "@/model/purchase/purchase";
import type { TimeWindow } from "@/model/time-window";
import type { ViewerHearing } from "@/model/viewer";
import { COUNT_KEY, CURSOR_KEY, WINDOW_AFTER_KEY, WINDOW_BEFORE_KEY } from "./query";

/** 末尾に近づいたと見なす距離。画面に入り切る前に読み始めて、待たせる時間を短くする。 */
const PREFETCH_MARGIN = "400px";

/** 続きの取得が今どこに居るか。終端かどうかは読み込んだページが決めるため含めない。 */
type FetchPhase = "idle" | "loading" | "failed" | "viewer-changed";

const VIEWER_CHANGED_MESSAGE = "ログインしている人が変わりました。画面を読み込み直してください。";

/** 画面を開いた人が、いまも見ているとは限らない失敗の分類。 */
const VIEWER_FAILURES: ReadonlySet<string | undefined> = new Set([
  ErrorKind.UNAUTHENTICATED,
  ErrorKind.PERMISSION_DENIED,
  ErrorKind.VIEWER_CHANGED,
]);

/** 訊くだけで、答えを聞かない側。中身を隠すのも外すのも、囲んでいる区画が行う。 */
const UNHEARD: ViewerHearing = {
  onAsked: () => {},
  onConfirmed: () => {},
  onDropped: () => {},
};

/** 読み進めた履歴の状態と、続きを読む手段。 */
export type InfinitePurchases = {
  /** 読み込み済みのすべての購入。 */
  readonly items: readonly PurchaseHistoryEntry[];
  /** 続きの読み込みの状態。読み直す操作は失敗したときだけ載る。 */
  readonly loadMore: LoadMoreState;
  /** 一覧の末尾に置く目印。ここが見えたら続きを読む。 */
  readonly sentinelRef: RefObject<HTMLDivElement | null>;
};

/**
 * 購入履歴を読み進める。
 *
 * @remarks
 * 初回ページは受け取るだけで取得しません。取得するのは Server Component であり、この hook が
 * 担うのは 2 ページ目以降だけです。
 *
 * **続きの取得にも `window` をそのまま渡す。** 解き直さない
 * （[機能要件](../../../../docs/spec/route/shop/purchases/page.function.md#pagination)）。
 *
 * **資格情報が切れたら、続きの失敗として扱いません。** `router.refresh()` でサーバへ描き直しを
 * 頼み、送り先の判断は route の確定認可へ委ねます。
 *
 * **ログインの理由で断られたら、いまの人を訊きます。** 本人のままなら、読み終えた分は残ります。
 *
 * **別の一覧に切り替えるときは、この hook を使う部品の `key` を変えてください。** 読み進めた分は、
 * 自分では捨てません。
 *
 * **`ViewerBoundary` の内側で使います。** 外側では画面を開いた人の値が空になり、続きの取得は断られます。
 *
 * @param initial - Server Component が取得した最初のページ
 * @param window - いま効いている期間の区間。続きの取得にそのまま渡す
 * @param pageSize - 1 度に読み込む件数
 * @returns 読み込み済みの購入・続きの読み込みの状態・末尾の目印
 */
export function useInfinitePurchases(
  initial: CursorPage<PurchaseHistoryEntry>,
  window: TimeWindow,
  pageSize: number,
): InfinitePurchases {
  const router = useRouter();
  const viewer = useViewerValue();
  const { hear } = usePersonalVisibility();
  const [page, setPage] = useState(initial);
  const [phase, setPhase] = useState<FetchPhase>("idle");
  const abortRef = useRef<AbortController | null>(null);

  /** 続きを 1 ページ分取りに行く。取得中と、続きが無いときは何もしない。 */
  const loadMore = useCallback(() => {
    const cursor = page.nextCursor;

    if (cursor === null || phase === "loading") {
      return;
    }

    const controller = new AbortController();

    abortRef.current?.abort();
    abortRef.current = controller;
    setPhase("loading");

    const params = new URLSearchParams();

    params.set(COUNT_KEY, String(pageSize));
    params.set(CURSOR_KEY, cursor);

    if (window.after !== undefined) {
      params.set(WINDOW_AFTER_KEY, window.after);
    }

    if (window.before !== undefined) {
      params.set(WINDOW_BEFORE_KEY, window.before);
    }

    fetchPurchaseHistoryPage(params, viewer, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) {
          return;
        }

        setPage((loaded) => appendCursorPage(loaded, next));
        setPhase("idle");
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        const kind = findAppError(cause)?.kind;

        if (VIEWER_FAILURES.has(kind)) {
          const hearing = hear(UNHEARD);
          hearing.ask();
          hearing.stop();
        }

        if (kind === ErrorKind.UNAUTHENTICATED) {
          router.refresh();

          return;
        }

        setPhase(kind === ErrorKind.VIEWER_CHANGED ? "viewer-changed" : "failed");
      });
  }, [hear, page.nextCursor, pageSize, phase, router, viewer, window]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      setPhase((current) => (current === "loading" ? "idle" : current));
    },
    [],
  );

  const sentinelRef = useOnVisible(loadMore, {
    next: phase === "viewer-changed" ? null : page.nextCursor,
    rootMargin: PREFETCH_MARGIN,
  });

  if (page.nextCursor === null) {
    return { items: page.items, loadMore: { status: "exhausted" }, sentinelRef };
  }

  if (phase === "viewer-changed") {
    return {
      items: page.items,
      loadMore: { status: "stopped", message: VIEWER_CHANGED_MESSAGE },
      sentinelRef,
    };
  }

  return {
    items: page.items,
    loadMore: phase === "failed" ? { status: "failed", onRetry: loadMore } : { status: phase },
    sentinelRef,
  };
}
