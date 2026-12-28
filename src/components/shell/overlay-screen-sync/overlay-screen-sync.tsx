"use client";

import { usePathname, useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useLayoutEffect } from "react";
import { flushSync } from "react-dom";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";

/**
 * 画面が変わったことを、開いている面の持ち主へ知らせる。
 *
 * @remarks
 * 経路か検索条件が変わると、前の画面で開いた面はすべて閉じます。
 *
 * @returns 何も描画しない
 */
export function OverlayScreenSync() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  // 画面が変わらない取り直しでも、履歴の state は作り直される。その描画でも下の effect を走らせる。
  useSelectedLayoutSegments();

  useEffect(() => overlayHistoryStore.listen(), []);

  useLayoutEffect(() => {
    overlayHistoryStore.sync(`${pathname}?${search}`);
  });

  useEffect(() => {
    /** 文書を離れる前に閉じる。描画を待つと、開いたままの姿が保存されて戻ってくる。 */
    const close = () => flushSync(() => overlayHistoryStore.dismissAll());

    window.addEventListener("pagehide", close);

    return () => window.removeEventListener("pagehide", close);
  }, []);

  return null;
}
