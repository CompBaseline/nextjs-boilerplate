"use client";

import { useRouter } from "next/navigation";
import { startTransition, useCallback } from "react";

/**
 * error 境界の再試行を、サーバーから取り直してから描き直す形にする。
 *
 * @remarks
 * `reset` だけでは手元にある結果で描き直すので、失敗した送信の記録が画面に出ません。
 *
 * @param reset - framework が渡す、その境界を描き直す口
 * @returns 押したときに走らせる関数
 */
export function useBoundaryRetry(reset: () => void): () => void {
  const router = useRouter();

  return useCallback(() => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [reset, router]);
}
