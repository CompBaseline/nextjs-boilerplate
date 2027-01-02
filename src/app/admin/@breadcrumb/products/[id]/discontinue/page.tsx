import { personalSlot } from "@/app/personal-page";
import { AdminProductDiscontinueBreadcrumbContent } from "@/features/admin/products/discontinue/breadcrumb-content";
import { toProductId } from "@/model/product/product";

/** 廃番画面の階層を、`params` を解いてから描く。 */
async function AdminProductDiscontinueBreadcrumbData({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  return <AdminProductDiscontinueBreadcrumbContent id={toProductId(id)} />;
}

/** 商品を廃番にする画面の slot。 */
const AdminProductDiscontinueBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: null,
  content: AdminProductDiscontinueBreadcrumbData,
});

export default AdminProductDiscontinueBreadcrumb;
