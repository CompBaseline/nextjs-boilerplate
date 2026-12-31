"use client";

import { useBoundaryFeedback } from "@/app/use-boundary-feedback";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { AdminScreenError } from "@/features/admin/ui/error-state/error-state";

/**
 * 管理画面の error 境界。
 *
 * @remarks
 * `/admin` の直下へ置きます。ここが無いと配下の取得の失敗が `global-error` まで抜け、
 * 脇の導線も header も失われた素の画面になります。
 *
 * 利用者向けの文言と問い合わせ番号の扱いは [README](../README.md#conventions-for-failure-and-absence-surfaces)
 * を参照してください。
 */
export default function AdminError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const feedback = useBoundaryFeedback(error, retry);

  return (
    <ContentContainer className="py-8">
      <AdminScreenError {...feedback} />
    </ContentContainer>
  );
}
