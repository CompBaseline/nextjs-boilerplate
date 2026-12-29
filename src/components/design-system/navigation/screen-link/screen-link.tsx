"use client";

import Link from "next/link";
import { type ComponentProps, useCallback } from "react";
import { flushSync } from "react-dom";

import { overlayHistoryStore } from "../../overlay/overlay-history-store";
import { ownKeysOf, restartScreen } from "./use-screen-restarts";

/** {@link ScreenLink} の props。`next/link` のもののうち、`onNavigate` は受け取らない。 */
export type ScreenLinkProps = Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & {
  /** 行き先の経路と検索条件。`#` は付けない。 */
  href: string;
};

/**
 * 画面への導線。押すと、行き先の画面を最初から開く。
 *
 * @remarks
 * 読み進めた分などの状態は、持ち主が `useScreenRestarts` で捨てます。いま開いている画面へのものなら、
 * 被せた面を閉じ、先頭へも戻ります。別のタブで開くときは、`next/link` と同じです。
 */
export function ScreenLink({ href, ...props }: ScreenLinkProps) {
  /** 行き先の画面に、開き直すよう知らせる。画面の取り直しは、この後の移動が行う。 */
  const restart = useCallback(() => {
    const url = new URL(href, window.location.href);
    const isCurrent = () => overlayHistoryStore.isCurrent(url, ownKeysOf(url.pathname));

    if (!isCurrent()) {
      // 条件だけが違う画面は、移った先で一覧ごと作り直される。先に捨てると、待つ間に見た目が動く。
      if (url.pathname !== window.location.pathname) {
        restartScreen(url.pathname);
      }

      return;
    }

    flushSync(() => {
      overlayHistoryStore.dismissAll();
      restartScreen(url.pathname);
    });
    // 画面の下で書いた URL が残っていると、同じ画面への移動でも履歴が 1 件増える。
    overlayHistoryStore.rewrite(url);
    // 引き出しは、閉じた後の描画の前に、開く前のスクロールの位置へ戻すことがある。その後に送る。
    // それまでに別の画面へ戻っていれば、その画面の位置には触らない。
    requestAnimationFrame(() => {
      if (isCurrent()) {
        window.scrollTo(0, 0);
      }
    });
  }, [href]);

  return <Link {...props} href={href} onNavigate={restart} />;
}
