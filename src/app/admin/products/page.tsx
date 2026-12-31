import type { Metadata } from "next";

import { personalPage } from "@/app/personal-page";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { AdminProductListPageContent } from "@/features/admin/products/list/page-content";
import { AdminProductListSkeleton } from "@/features/admin/products/list/ui/skeleton/skeleton";
import type { RawSearchParams } from "@/model/search-params";

export const metadata: Metadata = {
  title: "商品一覧管理",
  robots: { index: false, follow: false },
};

/**
 * 一覧の中身。
 */
async function AdminProductListContent({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  return <AdminProductListPageContent searchParams={await searchParams} />;
}

/**
 * 管理側の商品一覧管理。
 *
 * @remarks
 * 索引に載せない理由は `docs/spec/route/admin/layout.function.md#keep-out-of-search-indexes`。
 */
const AdminProductsPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>商品一覧管理</PageHeaderTitle>
        <PageHeaderDescription>
          未公開を含むすべての商品を確認し、作成・編集・在庫の補充へ進みます。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminProductListSkeleton />,
  content: AdminProductListContent,
});

export default AdminProductsPage;
