"use client";

import { usePathname, useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { Suspense, useLayoutEffect } from "react";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { useOverlayHistoryListener } from "@/components/design-system/overlay/use-overlay-history-listener";

/**
 * 戻る操作の通知を受け取り始め、文書を離れるときに面を閉じる。ルーターの内側に居ない画面へ置く。
 *
 * @remarks
 * ルートのエラー画面が使います。ほかの画面は {@link OverlayHistoryBridge} を使います。
 */
export function OverlayHistoryListener() {
  useOverlayHistoryListener();

  return null;
}

/** 画面が変わったことを、開いている面の持ち主へ知らせる。 */
function OverlayScreenSync() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // 画面が変わらない取り直しでも、履歴の state は作り直される。その描画でも下の effect を走らせる。
  useSelectedLayoutSegments();

  useLayoutEffect(() => {
    overlayHistoryStore.sync(`${pathname}?${search}`);
  });

  return null;
}

/**
 * 被せた面の履歴と、ルーターの画面の移動をつなぐ。何も描画しない。
 *
 * @remarks
 * ルートレイアウトに 1 つ、`Suspense` の外に置きます。理由は [README](./README.md#design) を参照。
 */
export function OverlayHistoryBridge() {
  return (
    <>
      <OverlayHistoryListener />
      <Suspense fallback={null}>
        <OverlayScreenSync />
      </Suspense>
    </>
  );
}
