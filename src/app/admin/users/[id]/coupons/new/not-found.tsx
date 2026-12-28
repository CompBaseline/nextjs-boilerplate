import Link from "next/link";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { ADMIN_DASHBOARD_PATH } from "@/features/admin/paths";

/**
 * 発行の画面の not-found 境界。
 *
 * @remarks
 * 親の境界に任せると、layout が持つ発行の記録ごと置き換わります。
 */
export default function AdminUserCouponNewNotFound() {
  return (
    <div className="flex flex-col items-start gap-4">
      <h2 className="font-emphasis text-xl">{getDefaultErrorMeta(ErrorKind.NOT_FOUND).message}</h2>
      <Link className="underline" href={ADMIN_DASHBOARD_PATH}>
        ダッシュボードへ戻る
      </Link>
    </div>
  );
}
