import { type ComponentType, type ReactNode, Suspense } from "react";

import { MANAGED_USER_PAGE_MAX } from "@/adapters/server/api/users";
import type { RawSearchParams } from "@/model/search-params";
import { withScreenSpan } from "@/observability/render-span";
import type { WithdrawUserAction } from "./form-state";
import { ADMIN_USER_PAGE_SIZE } from "./page-size";
import { toAdminUserListLocation } from "./read-location";
import { AdminUserResults } from "./results";
import { AdminUserListSkeleton } from "./ui/skeleton/skeleton";
import { UserWithdrawal } from "./ui/withdrawal/withdrawal";
import { AdminUserListView } from "./view";

/** `AdminUserListPageContent` の props。 */
export type AdminUserListPageContentProps = {
  /** route が受け取った素の検索条件。 */
  searchParams: RawSearchParams;
  /** 退会の送信先。 */
  withdrawAction: WithdrawUserAction;
  /** 一覧の取得の失敗を受け、再試行を出す境界。 */
  ListBoundary: ComponentType<{ title: string; children: ReactNode }>;
};

/**
 * 利用者一覧の URL 解釈と画面の組み立て。
 *
 * @remarks
 * **取り直す範囲をここで区切ります。** 待機の境界を一覧本体だけに掛けるため、絞り込みの欄は取得を
 * 待たずに描かれます。欄ごと消えると、範囲を選び直した先が見えません。
 *
 * **場所が変わったら作り直します**（`key`）。同じ位置に留まったまま中身だけ入れ替わると、前の
 * ページの行や失敗が残ります。
 *
 * **取得の失敗は、退会の結果の内側で受けます。** 外側で受けると、退会の結果も一緒に消えます。
 *
 * ページ番号の上限は、取得の口が公開する `MANAGED_USER_PAGE_MAX` を渡します（値を書き写しません）。
 *
 * @param props - 画面が受け取った検索条件・退会の送信先・一覧の失敗を受ける境界
 */
export const AdminUserListPageContent = withScreenSpan(
  "features/admin/users/list/page-content",
  ({ ListBoundary, searchParams, withdrawAction }: AdminUserListPageContentProps) => {
    const location = toAdminUserListLocation(searchParams, MANAGED_USER_PAGE_MAX);
    const place = `${location.scope}-${location.page}`;

    return (
      <AdminUserListView scope={location.scope}>
        <UserWithdrawal place={place} withdrawAction={withdrawAction}>
          <ListBoundary key={place} title="利用者の一覧を表示できませんでした">
            <Suspense fallback={<AdminUserListSkeleton />}>
              <AdminUserResults location={location} perPage={ADMIN_USER_PAGE_SIZE} />
            </Suspense>
          </ListBoundary>
        </UserWithdrawal>
      </AdminUserListView>
    );
  },
);
