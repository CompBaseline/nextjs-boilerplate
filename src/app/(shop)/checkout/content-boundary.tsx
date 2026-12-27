"use client";

import { catchError, type ErrorInfo } from "next/error";
import { type ReactNode, useCallback, useTransition } from "react";

import { boundaryFeedback } from "@/app/boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { PlaceOrderSubmission } from "@/features/checkout/confirm/ui/place-order-submission/place-order-submission";
import { PlaceOrderUnreadable } from "@/features/checkout/confirm/ui/place-order-submit/place-order-submit";
import type { PlaceOrderActions } from "@/features/checkout/form-state";

/** 画面の中身を読めなかったことを、残っている確定の結果と並べて出す。 */
function UnreadableContent({ error, retry }: Pick<ErrorInfo, "error" | "retry">) {
  const [retryPending, startRetry] = useTransition();
  const refetch = useCallback(() => {
    startRetry(retry);
  }, [retry]);
  const feedback = boundaryFeedback(
    error instanceof Error ? error : new Error(String(error)),
    refetch,
  );

  return (
    <div className="flex flex-col gap-4">
      <PlaceOrderUnreadable />
      <ApiErrorAlert {...feedback} retryPending={retryPending} />
    </div>
  );
}

const UnreadableContentBoundary = catchError((_props: object, { error, retry }) => (
  <UnreadableContent error={error} retry={retry} />
));

/** {@link CheckoutContentBoundary} の props。 */
export type CheckoutContentBoundaryProps = {
  /** 確定を送る Server Action の組。 */
  actions: PlaceOrderActions;
  /** 画面の中身。 */
  children: ReactNode;
};

/**
 * 購入確認の中身の失敗を画面の中で受け、確定の送信をその外側に残す境界。
 *
 * @remarks
 * `error.tsx` に任せないのは、そこまで届くと確定の結果と冪等キーが画面ごと失われるためです。
 * 同じ理由で、`PlaceOrderSubmission` を失敗を受ける境界の内側へ移しません。
 *
 * 再試行には `retry` を渡します。`reset` は描き直すだけで、中身を取り直しません。取り直しを待つあいだは
 * 押せなくします。続けて取り直すと、2 回目からは値上がりが伝わらず、確かめを出せません。
 */
export function CheckoutContentBoundary({ actions, children }: CheckoutContentBoundaryProps) {
  return (
    <PlaceOrderSubmission actions={actions}>
      <UnreadableContentBoundary>{children}</UnreadableContentBoundary>
    </PlaceOrderSubmission>
  );
}
