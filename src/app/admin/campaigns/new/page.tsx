import type { Metadata } from "next";
import { HeldSubmissions } from "@/app/held-submissions";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { AdminCampaignCreatePageContent } from "@/features/admin/campaigns/new/page-content";
import { AdminCampaignCreateSkeleton } from "@/features/admin/campaigns/new/ui/skeleton/skeleton";
import { createCampaignAction } from "../actions";

export const metadata: Metadata = {
  title: "キャンペーンの新規作成",
  robots: { index: false, follow: false },
};

/** キャンペーンを定義するフォーム。 */
function AdminCampaignNewContent() {
  return (
    <HeldSubmissions>
      <ScreenViewer>
        <AdminCampaignCreatePageContent createAction={createCampaignAction} />
      </ScreenViewer>
    </HeldSubmissions>
  );
}

/** キャンペーンを定義する画面。 */
const AdminCampaignNewPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>キャンペーンの新規作成</PageHeaderTitle>
        <PageHeaderDescription>
          コードと、受け取った人へ配るクーポンの内容を決めます。定義すると一覧へ戻ります。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminCampaignCreateSkeleton />,
  content: AdminCampaignNewContent,
});

export default AdminCampaignNewPage;
