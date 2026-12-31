import type { Metadata } from "next";
import { HeldSubmissions } from "@/app/held-submissions";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import { AdminInquiryDetailPageContent } from "@/features/admin/inquiries/detail/page-content";
import { AdminInquiryDetailSkeleton } from "@/features/admin/inquiries/detail/ui/skeleton/skeleton";
import { toInquiryId } from "@/model/inquiry/inquiry";
import { replyInquiryAction } from "../actions";

export const metadata: Metadata = {
  title: "問い合わせの対応",
  robots: { index: false, follow: false },
};

/** やり取りの中身。 */
async function AdminInquiryDetailContent({ params }: { params: Promise<{ inquiryId: string }> }) {
  const { inquiryId } = await params;

  return (
    <HeldSubmissions>
      <ScreenViewer>
        <AdminInquiryDetailPageContent
          inquiryId={toInquiryId(inquiryId)}
          replyAction={replyInquiryAction}
        />
      </ScreenViewer>
    </HeldSubmissions>
  );
}

/**
 * 問い合わせ 1 件に回答する画面。
 *
 * @remarks
 * 一覧と別のルートにします。1 つの画面に一覧と対応を同居させると、どの問い合わせを開いているかが
 * URL から失われ、戻る操作も共有もできなくなります。
 */
const AdminInquiryDetailPage = personalPage({
  viewedAs: "admin",
  heading: null,
  fallback: <AdminInquiryDetailSkeleton />,
  content: AdminInquiryDetailContent,
});

export default AdminInquiryDetailPage;
