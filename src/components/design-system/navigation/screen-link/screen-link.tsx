"use client";

import Link from "next/link";
import { type ComponentProps, useCallback } from "react";
import { flushSync } from "react-dom";

import { overlayHistoryStore } from "../../overlay/overlay-history-store";
import { restartScreen } from "./use-screen-restarts";

/** {@link ScreenLink} の props。`next/link` のもののうち、`onNavigate` は受け取らない。 */
export type ScreenLinkProps = Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & {
  /** 行き先の経路と検索条件。`#` は付けない。 */
  href: string;
};

/**
 * 画面への導線。いま開いている画面へのものを押すと、その画面を最初から開き直す。
 *
 * @remarks
 * 開き直すと、被せた面を閉じ、先頭へ戻ります。読み進めた分などの状態は、持ち主が
 * `useScreenRestarts` で捨てます。別の画面へ移るときと、別のタブで開くときは、`next/link` と同じです。
 */
export function ScreenLink({ href, ...props }: ScreenLinkProps) {
  /** 行き先がいま開いている画面なら、開き直す。画面の取り直しは、この後の移動が行う。 */
  const restartIfCurrent = useCallback(() => {
    const url = new URL(href, window.location.href);

    if (!overlayHistoryStore.isCurrent(url)) {
      return;
    }

    flushSync(() => {
      overlayHistoryStore.dismissAll();
      restartScreen();
    });
    // 画面の下で書いた URL が残っていると、同じ画面への移動でも履歴が 1 件増える。
    overlayHistoryStore.rewrite(url);
    // 引き出しは、閉じた後の描画の前に、開く前のスクロールの位置へ戻すことがある。その後に送る。
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }, [href]);

  return <Link {...props} href={href} onNavigate={restartIfCurrent} />;
}
