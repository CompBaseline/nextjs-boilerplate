"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";

/**
 * マイページの error 境界。
 *
 * @remarks
 * 置く理由と、文言をここで組み立てない理由は、同層の README の
 * "Conventions for Failure and Absence Surfaces" が持ちます。
 *
 * 取得が 1 系統落ちただけで戻る導線ごと失うのは、この画面の失敗の重さに合いません。
 */
export default function MypageError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const feedback = useBoundaryFeedback(error, retry);

  return (
    <ContentContainer className="py-8">
      <ApiErrorAlert {...feedback} />
    </ContentContainer>
  );
}
