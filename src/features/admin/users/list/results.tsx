import { getManagedUserPage } from "@/adapters/server/api/users";
import { toPageCount } from "@/model/pagination";
import { MoveToLastPage } from "../../move-to-last-page";
import { toPageLinks } from "../../page-window";
import { OffsetPagination } from "../../ui/offset-pagination/offset-pagination";
import { type AdminUserListLocation, toActiveParam, toUserListHref } from "./query";
import { toAdminUserRows } from "./row";
import { AdminUserListSkeleton } from "./ui/skeleton/skeleton";
import { WithdrawableUserList } from "./ui/withdrawable-list/withdrawable-list";

/** `AdminUserResults` の props。 */
export type AdminUserResultsProps = {
  /** URL が表す、いま見ている場所。 */
  location: AdminUserListLocation;
  /** 1 ページに並べる件数。 */
  perPage: number;
};

/**
 * 条件に一致する 1 ページぶんの利用者。
 *
 * @remarks
 * 取り直す範囲の区切りは [`AdminUserListPageContent`](./page-content.tsx) が持ちます。
 *
 * 最後のページを越えた番号は、最後のページへ移します。最後のページは全件数から決まるので、
 * 取得した後でなければ分かりません。
 *
 * @param props - いま見ている場所・1 ページの件数
 */
export async function AdminUserResults({ location, perPage }: AdminUserResultsProps) {
  const active = toActiveParam(location.scope);
  const page = await getManagedUserPage({
    page: location.page,
    perPage,
    ...(active === undefined ? {} : { active }),
  });

  const pageCount = toPageCount(page.total, page.perPage);
  /**
   * いまの一覧の、指定したページの URL を組む。
   *
   * @param target - 移る先のページ番号
   * @returns そのページの URL
   */
  const hrefOf = (target: number) => toUserListHref({ scope: location.scope, page: target });

  if (location.page > pageCount) {
    return (
      <>
        <MoveToLastPage href={hrefOf(pageCount)} />
        <AdminUserListSkeleton />
      </>
    );
  }

  return (
    <WithdrawableUserList
      items={toAdminUserRows(page.items)}
      pagination={
        <OffsetPagination
          label="利用者一覧のページ送り"
          links={toPageLinks(location.page, pageCount, hrefOf)}
        />
      }
    />
  );
}
