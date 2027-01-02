import { personalSlot } from "@/app/personal-page";
import { AdminInquiryDetailBreadcrumbContent } from "@/features/admin/inquiries/detail/breadcrumb-content";

/** 問い合わせ 1 件に回答する画面の slot。 */
const AdminInquiryDetailBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: <AdminInquiryDetailBreadcrumbContent />,
  content: () => <AdminInquiryDetailBreadcrumbContent />,
});

export default AdminInquiryDetailBreadcrumb;
