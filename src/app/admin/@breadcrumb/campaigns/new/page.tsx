import { personalSlot } from "@/app/personal-page";
import { AdminCampaignCreateBreadcrumbContent } from "@/features/admin/campaigns/new/breadcrumb-content";

/** キャンペーンを定義する画面の slot。 */
const AdminCampaignNewBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: <AdminCampaignCreateBreadcrumbContent />,
  content: () => <AdminCampaignCreateBreadcrumbContent />,
});

export default AdminCampaignNewBreadcrumb;
