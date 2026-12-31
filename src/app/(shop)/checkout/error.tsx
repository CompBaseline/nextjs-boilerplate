"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";

/**
 * 購入確認の error 境界。
 *
 * @remarks
 * 置く理由と、文言をここで組み立てない理由は、同層の README の
 * "Conventions for Failure and Absence Surfaces" が持ちます。
 *
 * 確かめる内容を読めなかった失敗は `content-boundary.tsx` が画面の中で受け、確定の失敗は Server Action
 * が結果として返します。ここへ来るのは、確定の呼び出しそのものが失敗したときです。
 */
export default function CheckoutError({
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
