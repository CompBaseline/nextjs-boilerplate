import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { AdminProductStockPageContent } from "@/features/admin/products/stock/page-content";
import { AdminProductStockSkeleton } from "@/features/admin/products/stock/ui/skeleton/skeleton";
import { toProductId } from "@/model/product/product";
import { adjustProductStockAction } from "../../actions";

export const metadata: Metadata = {
  title: "在庫の補充",
  robots: { index: false, follow: false },
};

/**
 * 補充の中身。
 */
async function AdminProductStockContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return (
    <ScreenViewer>
      <AdminProductStockPageContent adjustAction={adjustProductStockAction} id={toProductId(id)} />
    </ScreenViewer>
  );
}

/**
 * 在庫を補充する画面。
 */
const AdminProductStockPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>在庫の補充</PageHeaderTitle>
        <PageHeaderDescription>
          増やす量・減らす量を指定します。更新すると一覧へ戻ります。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminProductStockSkeleton />,
  content: AdminProductStockContent,
});

export default AdminProductStockPage;
