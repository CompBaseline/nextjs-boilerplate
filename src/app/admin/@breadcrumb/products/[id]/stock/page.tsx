import { personalSlot } from "@/app/personal-page";
import { AdminProductStockBreadcrumbContent } from "@/features/admin/products/stock/breadcrumb-content";
import { toProductId } from "@/model/product/product";

/** 在庫補充画面の階層を、`params` を解いてから描く。 */
async function AdminProductStockBreadcrumbData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <AdminProductStockBreadcrumbContent id={toProductId(id)} />;
}

/** 在庫を補充する画面の slot。 */
const AdminProductStockBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: null,
  content: AdminProductStockBreadcrumbData,
});

export default AdminProductStockBreadcrumb;
