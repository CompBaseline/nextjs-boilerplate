"use client";

import { type ReactNode, useLayoutEffect } from "react";

import { useConfirmationTarget } from "../../../../use-confirmation-target";
import type { AdminUserRow } from "../../row";
import { AdminUserTable } from "../table/table";
import { UserWithdrawDialog } from "../withdraw-dialog/withdraw-dialog";
import { useUserWithdrawal } from "../withdrawal/withdrawal";

/** `WithdrawableUserList` の props。 */
export type WithdrawableUserListProps = {
  /** 並べる利用者。 */
  items: readonly AdminUserRow[];
  /** 一覧の下に置くページ送り。 */
  pagination?: ReactNode;
};

/**
 * 退会を確認して送れる利用者一覧。
 *
 * @remarks
 * **行と確認を繋ぐのがここの役目です。** 送信と結果は {@link useUserWithdrawal} から受け取り、
 * ここでは持ちません。
 *
 * 確認を成否によらず閉じる理由は [画面要件](../../../../../../../docs/spec/route/admin/users/page.screen.md#confirming-account-closure)。
 *
 * @param props - {@link WithdrawableUserListProps} を参照。
 */
export function WithdrawableUserList({ items, pagination }: WithdrawableUserListProps) {
  const { answer, formAction, reportListed } = useUserWithdrawal();
  const { target, confirm, dismiss } = useConfirmationTarget<AdminUserRow>(
    answer.result,
    (current) => current.id === answer.row,
  );

  useLayoutEffect(reportListed, [reportListed]);

  return (
    <>
      <AdminUserTable items={items} onWithdraw={confirm} pagination={pagination} />
      <UserWithdrawDialog formAction={formAction} onDismiss={dismiss} target={target} />
    </>
  );
}
