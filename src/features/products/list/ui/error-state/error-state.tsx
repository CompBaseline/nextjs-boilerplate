"use client";

import type { ComponentProps } from "react";

import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";

/** `ProductListError` の props。エラー境界が組んだものをそのまま受け取る。 */
export type ProductListErrorProps = Pick<
  ComponentProps<typeof ApiErrorAlert>,
  "error" | "onRetry" | "retryPending" | "retryRef"
>;

/**
 * 商品一覧または詳細の取得に失敗したときの表示。
 *
 * @param props - 境界が組んだ失敗と、再試行の操作
 */
export function ProductListError(props: ProductListErrorProps) {
  return <ApiErrorAlert {...props} title="商品を取得できませんでした" />;
}
