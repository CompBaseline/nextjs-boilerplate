"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";

/**
 * 購入履歴の error 境界。
 *
 * @remarks
 * この segment に境界を置く理由と、文言をここで組み立てない理由は、同層の README の
 * "Conventions for Failure and Absence Surfaces" が持ちます。
 */
export default function PurchaseHistoryError({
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
