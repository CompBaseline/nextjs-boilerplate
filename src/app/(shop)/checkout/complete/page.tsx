import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { CheckoutCompletePageContent } from "@/features/checkout/complete/page-content";
import { CheckoutCompleteSkeleton } from "@/features/checkout/complete/ui/skeleton/skeleton";
import type { RawSearchParams } from "@/model/search-params";

export const metadata: Metadata = {
  title: "購入完了",
  description: "確定した注文の控えと内訳を確認できます。",
  robots: { index: false, follow: false },
};

/**
 * 控えの中身。
 */
async function CheckoutCompleteContent({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  return (
    <CheckoutCompletePageContent
      heading={
        <PageHeader>
          <div>
            <PageHeaderTitle>購入完了</PageHeaderTitle>
            <PageHeaderDescription>
              ご注文を承りました。控えは後からも確認できます。
            </PageHeaderDescription>
          </div>
        </PageHeader>
      }
      searchParams={await searchParams}
    />
  );
}

/**
 * 購入完了。取得を待たず、殻と待機表示だけを先に配る route segment。
 */
const CheckoutCompletePage = personalPage({
  viewedAs: "person",
  heading: null,
  fallback: <CheckoutCompleteSkeleton />,
  content: CheckoutCompleteContent,
});

export default CheckoutCompletePage;
