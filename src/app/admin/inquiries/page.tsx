import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { AdminInquiryListPageContent } from "@/features/admin/inquiries/list/page-content";
import { AdminInquiryListSkeleton } from "@/features/admin/inquiries/list/ui/skeleton/skeleton";
import type { RawSearchParams } from "@/model/search-params";

export const metadata: Metadata = {
  title: "問い合わせ一覧",
  robots: { index: false, follow: false },
};

/**
 * 一覧の中身。
 */
async function AdminInquiryListContent({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  return (
    <ScreenViewer>
      <AdminInquiryListPageContent searchParams={await searchParams} />
    </ScreenViewer>
  );
}

/**
 * 問い合わせを一覧で見る画面。
 *
 * @remarks
 * 索引に載せない理由は `docs/spec/route/admin/layout.function.md#keep-out-of-search-indexes`。
 */
const AdminInquiryListPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>問い合わせ一覧</PageHeaderTitle>
        <PageHeaderDescription>
          利用者から届いた問い合わせを確認し、回答します。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminInquiryListSkeleton />,
  content: AdminInquiryListContent,
});

export default AdminInquiryListPage;
