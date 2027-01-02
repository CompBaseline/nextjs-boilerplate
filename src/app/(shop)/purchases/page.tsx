import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { requireRegisteredUser } from "@/features/account/registration-gate";
import { PURCHASE_HISTORY_PATH } from "@/features/purchases/facade/paths/paths";
import { PurchaseHistoryPageContent } from "@/features/purchases/history/page-content";
import { PurchaseHistorySkeleton } from "@/features/purchases/history/ui/skeleton/skeleton";
import type { RawSearchParams } from "@/model/search-params";

export const metadata: Metadata = {
  title: "購入履歴",
  description: "これまでの購入を、期間で絞り込みながら確認できます。",
  robots: { index: false, follow: false },
};

/**
 * 履歴の中身。
 */
async function PurchaseHistoryContent({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  await requireRegisteredUser(PURCHASE_HISTORY_PATH);

  return (
    <ScreenViewer>
      <PurchaseHistoryPageContent searchParams={await searchParams} />
    </ScreenViewer>
  );
}

/**
 * 購入履歴。
 *
 * @remarks
 * 確定認可をここで通します。`proxy.ts` の判定は前捌きです。
 */
const PurchaseHistoryPage = personalPage({
  viewedAs: "person",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>購入履歴</PageHeaderTitle>
        <PageHeaderDescription>
          注文日時の新しい順に並んでいます。期間で絞り込めます。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <PurchaseHistorySkeleton />,
  content: PurchaseHistoryContent,
});

export default PurchaseHistoryPage;
