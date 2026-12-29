"use client";

import { useEffect, useLayoutEffect } from "react";
import { flushSync } from "react-dom";

import { overlayHistoryStore } from "./overlay-history-store";

/** 開いている面をすべて閉じ、その描画まで済ませる。描画を待つと、開いたままの姿が保存されて戻ってくる。 */
function closeBeforeLeaving() {
  flushSync(() => overlayHistoryStore.dismissAll());
}

/**
 * 戻る操作の通知を受け取り始め、文書を離れるときに面を閉じる。
 *
 * @remarks
 * 文書に 1 つ、最初の描画で動く場所に置きます。戻る操作の通知は、外した後も受け取り続けます。
 */
export function useOverlayHistoryListener(): void {
  useLayoutEffect(() => overlayHistoryStore.listen(), []);

  useEffect(() => {
    window.addEventListener("pagehide", closeBeforeLeaving);

    return () => window.removeEventListener("pagehide", closeBeforeLeaving);
  }, []);
}
