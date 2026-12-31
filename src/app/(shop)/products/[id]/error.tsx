"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { ProductListError } from "@/features/products/list/ui/error-state/error-state";

/**
 * 商品詳細の error 境界。
 *
 * @remarks
 * 置く理由と、文言をここで組み立てない理由は、同層の README の
 * "Conventions for Failure and Absence Surfaces" が持ちます。
 */
export default function ProductDetailError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const feedback = useBoundaryFeedback(error, retry);

  return (
    <ContentContainer className="py-8">
      <ProductListError {...feedback} />
    </ContentContainer>
  );
}
