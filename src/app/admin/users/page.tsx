import type { Metadata } from "next";
import { ContentBoundary } from "@/app/content-boundary";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { AdminUserListPageContent } from "@/features/admin/users/list/page-content";
import { AdminUserListSkeleton } from "@/features/admin/users/list/ui/skeleton/skeleton";
import type { RawSearchParams } from "@/model/search-params";
import { withdrawUserAction } from "./actions";

export const metadata: Metadata = {
  title: "利用者一覧",
  robots: { index: false, follow: false },
};

/**
 * 一覧の中身。
 */
async function AdminUserListContent({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  return (
    <ScreenViewer>
      <AdminUserListPageContent
        ListBoundary={ContentBoundary}
        searchParams={await searchParams}
        withdrawAction={withdrawUserAction}
      />
    </ScreenViewer>
  );
}

/**
 * 利用者を一覧で見る画面。
 *
 * @remarks
 * 索引に載せない理由は `docs/spec/route/admin/layout.function.md#keep-out-of-search-indexes`。
 */
const AdminUserListPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>利用者一覧</PageHeaderTitle>
        <PageHeaderDescription>登録されている利用者を確認し、退会させます。</PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminUserListSkeleton />,
  content: AdminUserListContent,
});

export default AdminUserListPage;
