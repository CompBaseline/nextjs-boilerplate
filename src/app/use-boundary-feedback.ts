"use client";

import { useCallback, useEffect, useTransition } from "react";

import { boundaryFeedback } from "./boundary-feedback";
import { forgetRetry, rememberRetry, restoreRetryFocus } from "./retry-focus";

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
  const refetch = useCallback(() => {
    rememberRetry(retry);
    startRetry(retry);
  }, [retry]);
  const retryRef = useCallback(
    (button: HTMLButtonElement | null) => {
      if (button !== null) restoreRetryFocus(retry, button);
    },
    [retry],
  );

  // 作り直しでは、後始末より先に新しいボタンの ref が呼ばれる。取り直せたときは、ここで忘れる。
  useEffect(() => () => forgetRetry(retry), [retry]);

  return { ...boundaryFeedback(error, refetch), retryPending, retryRef };
}
