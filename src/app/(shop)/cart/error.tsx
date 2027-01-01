"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";

/**
 * カートの error 境界。
 *
 * @remarks
 * 置く理由と、文言をここで組み立てない理由は、同層の README の
 * "Conventions for Failure and Absence Surfaces" が持ちます。
 *
 * カートを引けなかっただけで商品へ戻る導線ごと失うのは、この失敗の重さに合いません。
 */
export default function CartError({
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
