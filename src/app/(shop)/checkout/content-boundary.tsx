"use client";

import { catchError, type ErrorInfo } from "next/error";

import { boundaryFeedback } from "@/app/boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { PlaceOrderUnreadable } from "@/features/checkout/confirm/ui/place-order-submit/place-order-submit";

/** 画面の中身を読めなかったことを、残っている確定の結果と並べて出す。 */
function UnreadableContent(_props: object, { error, retry }: ErrorInfo) {
  return (
    <div className="flex flex-col gap-4">
      <PlaceOrderUnreadable />
      <ApiErrorAlert
        {...boundaryFeedback(error instanceof Error ? error : new Error(String(error)), retry)}
      />
    </div>
  );
}

/**
 * 購入確認の中身の失敗を、画面の中で受ける境界。
 *
 * @remarks
 * `error.tsx` に任せないのは、そこまで届くと確定の結果と冪等キーが画面ごと失われるためです。
 * 再試行には `retry` を渡します。`reset` は描き直すだけで、中身を取り直しません。
 */
export const CheckoutContentBoundary = catchError(UnreadableContent);
