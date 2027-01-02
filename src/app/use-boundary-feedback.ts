"use client";

import { useCallback, useTransition } from "react";

import { usePersonalFocus } from "@/components/personal-layer";

import { boundaryFeedback } from "./boundary-feedback";
import { rememberRetry, restoreRetryFocus } from "./retry-focus";

/**
 * error 境界が受け取った失敗を、取り直しを待っているかと併せて、表示できる形へ組む。
 *
 * @remarks
 * 渡すのは framework の `retry` です。`reset` は手元にある結果で描き直すだけで、中身を取り直しません。
 *
 * @param error - 境界が受け取った失敗
 * @param retry - framework が渡す、取り直してからその境界を描き直す口
 * @returns 表示する失敗、押したときに走らせるもの、取り直しを待っているか、再試行のボタンに付ける ref
 */
export function useBoundaryFeedback(error: Error & { digest?: string }, retry: () => void) {
  const [retryPending, startRetry] = useTransition();
  const { runWhenShown } = usePersonalFocus();
  const refetch = useCallback(() => {
    rememberRetry(retry);
    startRetry(retry);
  }, [retry]);
  const retryRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (button === null) return;

      runWhenShown(() => {
        if (button.isConnected) restoreRetryFocus(retry, button);
      });
    },
    [retry, runWhenShown],
  );

  return { ...boundaryFeedback(error, refetch), retryPending, retryRef };
}
