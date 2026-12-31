import { personalSlot } from "@/app/personal-page";
import { AdminUserCouponNewBreadcrumbContent } from "@/features/admin/users/coupon-new/breadcrumb-content";
import { toUserId } from "@/model/user/user";

/** クーポン発行画面の階層を、`params` を解いてから描く。 */
async function AdminUserCouponNewBreadcrumbData({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <AdminUserCouponNewBreadcrumbContent id={toUserId(id)} />;
}

/** 利用者 1 人にクーポンを発行する画面の slot。 */
const AdminUserCouponNewBreadcrumb = personalSlot({
  viewedAs: "admin",
  fallback: null,
  content: AdminUserCouponNewBreadcrumbData,
});

export default AdminUserCouponNewBreadcrumb;
