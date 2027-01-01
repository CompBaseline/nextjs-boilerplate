import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import { requireRegisteredUser } from "@/features/account/registration-gate";
import { PurchaseDetailPageContent } from "@/features/purchases/detail/page-content";
import { PurchaseDetailSkeleton } from "@/features/purchases/detail/ui/skeleton/skeleton";
import { purchaseDetailPath } from "@/features/purchases/facade/paths/paths";

export const metadata: Metadata = {
  title: "購入詳細",
  description: "購入 1 件の控えと明細を確認できます。",
  robots: { index: false, follow: false },
};

/**
 * 控えの中身。
 *
 * @remarks
 * 確定認可もここで通します。`proxy.ts` の判定は前捌きです。
 */
async function PurchaseDetailContent({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;

  await requireRegisteredUser(purchaseDetailPath(code));

  return (
    <ScreenViewer>
      <PurchaseDetailPageContent purchaseCode={code} />
    </ScreenViewer>
  );
}

/**
 * 購入詳細。
 *
 * @remarks
 * 見出しを置きません（`docs/spec/route/shop/purchases/[code]/page.screen.md#headings`）。
 */
const PurchaseDetailPage = personalPage({
  viewedAs: "person",
  heading: null,
  fallback: <PurchaseDetailSkeleton />,
  content: PurchaseDetailContent,
});

export default PurchaseDetailPage;
