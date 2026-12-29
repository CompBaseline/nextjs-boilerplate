"use client";

import { usePathname, useSearchParams, useSelectedLayoutSegments } from "next/navigation";
import { useEffect, useLayoutEffect } from "react";
import { flushSync } from "react-dom";

import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";

/**
 * 戻る操作の通知を、ルーターより先に受け取り始める。
 *
 * @remarks
 * **ルートレイアウトの、`Suspense` の外に置きます。** Chromium は window に届く通知を、capture の指定に
 * よらず登録した順に渡します。ルーターは最初の描画の effect で登録するので、同じ描画の layout effect なら
 * 必ず先になります。登録は外さないので、ルートのエラー画面から戻った後も先のままです。
 * エラー画面から始まった文書でも先にするため、`global-error.tsx` にも置きます。`Suspense` の内側では登録が遅れ、ルーターが応答を待っている移動を捨てます。
 *
 * @returns 何も描画しない
 */
export function OverlayHistoryListener() {
  useLayoutEffect(() => overlayHistoryStore.listen(), []);

  useEffect(() => {
    /** 文書を離れる前に閉じる。描画を待つと、開いたままの姿が保存されて戻ってくる。 */
    const close = () => flushSync(() => overlayHistoryStore.dismissAll());

    window.addEventListener("pagehide", close);

    return () => window.removeEventListener("pagehide", close);
  }, []);

  return null;
}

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

  useLayoutEffect(() => {
    overlayHistoryStore.sync(`${pathname}?${search}`);
  });

  return null;
}
