import { personalSlot } from "@/app/personal-page";
import { BulkIssueBreadcrumbContent } from "@/features/admin/coupons/bulk-issue/breadcrumb-content";

const AdminBulkIssueBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: <BulkIssueBreadcrumbContent />,
  content: () => <BulkIssueBreadcrumbContent />,
});

export default AdminBulkIssueBreadcrumb;
