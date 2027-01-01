import { personalSlot } from "@/app/personal-page";
import { AdminProductCreateBreadcrumbContent } from "@/features/admin/products/new/breadcrumb-content";

/** 商品を作る画面の slot。 */
const AdminProductNewBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: <AdminProductCreateBreadcrumbContent />,
  content: () => <AdminProductCreateBreadcrumbContent />,
});

export default AdminProductNewBreadcrumb;
