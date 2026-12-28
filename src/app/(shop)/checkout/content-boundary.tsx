"use client";

import type { ReactNode } from "react";

import { ContentBoundary } from "@/app/content-boundary";
import { PlaceOrderSubmission } from "@/features/checkout/confirm/ui/place-order-submission/place-order-submission";
import { PlaceOrderUnreadable } from "@/features/checkout/confirm/ui/place-order-submit/place-order-submit";
import type { PlaceOrderActions } from "@/features/checkout/form-state";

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
 * 取り直しを待つあいだ再試行を押せなくする `ContentBoundary` の動きに頼っています。続けて取り直すと、
 * 2 回目からは値上がりが伝わらず、確かめを出せません。
 */
export function CheckoutContentBoundary({ actions, children }: CheckoutContentBoundaryProps) {
  return (
    <PlaceOrderSubmission actions={actions}>
      <ContentBoundary lead={<PlaceOrderUnreadable />}>{children}</ContentBoundary>
    </PlaceOrderSubmission>
  );
}
