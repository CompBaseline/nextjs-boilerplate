import { personalSlot } from "@/app/personal-page";
import { AdminProductEditBreadcrumbContent } from "@/features/admin/products/edit/breadcrumb-content";
import { toProductId } from "@/model/product/product";

/** 編集画面の階層を、`params` を解いてから描く。 */
async function AdminProductEditBreadcrumbData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <AdminProductEditBreadcrumbContent id={toProductId(id)} />;
}

/** 商品を編集する画面の slot。 */
const AdminProductEditBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: null,
  content: AdminProductEditBreadcrumbData,
});

export default AdminProductEditBreadcrumb;
