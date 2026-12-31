"use client";

import { useSyncExternalStore } from "react";

/**
 * 描いた場所は変わらない。購読しないので、解除も何もしない。
 *
 * @returns 何もしない解除関数。
 */
function subscribeToNothing(): () => void {
  return () => undefined;
}

/**
 * ブラウザで描いているか。
 *
 * @remarks
 * server の描画と最初の描画では false です。effect で後から切り替えると、mount した直後にもう
 * 1 回描き直すことになります。
 *
 * @returns ブラウザで描いていれば true
 */
export function useIsInBrowser(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}
