"use client";

import type { ComponentProps } from "react";

import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";

/** `AdminScreenError` の props。エラー境界が組んだものをそのまま受け取る。 */
export type AdminScreenErrorProps = Pick<
  ComponentProps<typeof ApiErrorAlert>,
  "error" | "onRetry" | "retryPending" | "retryRef"
>;

/**
 * 管理側の画面の取得に失敗したときの表示。
 *
 * @remarks
 * **どの画面が落ちたかを言いません。** 使うのは `/admin` に 1 枚だけ置かれた error 境界で、
 * そこには落ちた画面の区別が届きません。画面ごとの文言にすると、当たらない画面で嘘になります。
 *
 * @param props - 境界が組んだ失敗と、再試行の操作
 */
export function AdminScreenError(props: AdminScreenErrorProps) {
  return <ApiErrorAlert {...props} title="この画面を表示できませんでした" />;
}
