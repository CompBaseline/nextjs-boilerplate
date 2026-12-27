"use client";

import { catchError, type ErrorInfo } from "next/error";
import { type ReactNode, useCallback, useTransition } from "react";

import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";

import { boundaryFeedback } from "./boundary-feedback";

/** {@link ContentBoundary} の props。 */
export type ContentBoundaryProps = {
  /** 失敗の表示の上に出すもの。 */
  lead?: ReactNode;
  /** 画面の中身。 */
  children: ReactNode;
};

/** 中身を読めなかったことと、再試行を出す。 */
function UnreadableContent({
  error,
  retry,
  lead,
}: Pick<ErrorInfo, "error" | "retry"> & Pick<ContentBoundaryProps, "lead">) {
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
      {lead}
      <ApiErrorAlert {...feedback} retryPending={retryPending} />
    </div>
  );
}

const CatchUnreadable = catchError(
  ({ lead }: Pick<ContentBoundaryProps, "lead">, { error, retry }) => (
    <UnreadableContent error={error} lead={lead} retry={retry} />
  ),
);

/**
 * 画面の中身の失敗を画面の中で受け、外側にあるものを残す境界。
 *
 * @remarks
 * `error.tsx` に任せないのは、そこまで届くと、送信の記録と案内が画面ごと差し替わるためです。
 *
 * 再試行には `retry` を渡します。`reset` は描き直すだけで、中身を取り直しません。
 */
export function ContentBoundary({ lead, children }: ContentBoundaryProps) {
  return <CatchUnreadable lead={lead}>{children}</CatchUnreadable>;
}
