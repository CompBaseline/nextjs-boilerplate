"use client";

import { catchError, type ErrorInfo } from "next/error";
import type { ReactNode } from "react";

import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";

import { useBoundaryFeedback } from "./use-boundary-feedback";

/** {@link ContentBoundary} の props。 */
export type ContentBoundaryProps = {
  /** 失敗の表示の上に出すもの。 */
  lead?: ReactNode;
  /**
   * 何を表示できなかったかを名指しする見出し。省くと「処理に失敗しました」になる。配信が入れ替わったことに
   * よる失敗では使わず、読み込み直しへ誘導する見出しを出す。
   */
  title?: string;
  /** 画面の中身。 */
  children: ReactNode;
};

/** 中身を読めなかったことと、再試行を出す。 */
function UnreadableContent({
  error,
  retry,
  lead,
  title,
}: Pick<ErrorInfo, "error" | "retry"> & Pick<ContentBoundaryProps, "lead" | "title">) {
  const feedback = useBoundaryFeedback(
    error instanceof Error ? error : new Error(String(error)),
    retry,
  );

  return (
    <div className="flex flex-col gap-4">
      {lead}
      <ApiErrorAlert {...feedback} title={title} />
    </div>
  );
}

const CatchUnreadable = catchError(
  ({ lead, title }: Pick<ContentBoundaryProps, "lead" | "title">, { error, retry }) => (
    <UnreadableContent error={error} lead={lead} retry={retry} title={title} />
  ),
);

/**
 * 画面の中身の失敗を画面の中で受け、外側にあるものを残す境界。
 *
 * @remarks
 * `error.tsx` に任せないのは、そこまで届くと、送信の記録と案内が画面ごと差し替わるためです。
 *
 * 失敗の表示は、パスが変わるか再試行するまで残ります。検索条件で中身が替わる所では、その条件を
 * `key` に渡してください。
 */
export function ContentBoundary({ lead, title, children }: ContentBoundaryProps) {
  return (
    <CatchUnreadable lead={lead} title={title}>
      {children}
    </CatchUnreadable>
  );
}
