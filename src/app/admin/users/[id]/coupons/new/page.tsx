import type { Metadata } from "next";
import { Suspense } from "react";

import { AdminUserCouponNewPageContent } from "@/features/admin/users/coupon-new/page-content";
import { AdminUserCouponNewSkeleton } from "@/features/admin/users/coupon-new/ui/skeleton/skeleton";
import { toUserId } from "@/model/user/user";

import { issueActionsFor } from "./issue-actions";

export const metadata: Metadata = {
  title: "クーポンの発行",
  robots: { index: false, follow: false },
};

/**
 * 発行の画面の中身。
 */
async function AdminUserCouponNewContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return <AdminUserCouponNewPageContent actions={issueActionsFor(id)} id={toUserId(id)} />;
}

/** 利用者 1 人にクーポンを発行する画面。見出しと発行の記録は、同じ区画の layout が持つ。 */
export default function AdminUserCouponNewPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<AdminUserCouponNewSkeleton />}>
      <AdminUserCouponNewContent params={params} />
    </Suspense>
  );
}
