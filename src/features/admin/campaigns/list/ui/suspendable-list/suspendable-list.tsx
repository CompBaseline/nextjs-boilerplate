"use client";

import { type ReactNode, useCallback, useEffect, useLayoutEffect } from "react";

import { useConfirmationTarget } from "../../../../use-confirmation-target";
import type { AdminCampaignRow } from "../../row";
import { CampaignSuspendDialog, type SuspendConfirmation } from "../suspend-dialog/suspend-dialog";
import { useCampaignSuspension } from "../suspension/suspension";
import { AdminCampaignTable } from "../table/table";

/** `SuspendableCampaignList` の props。 */
export type SuspendableCampaignListProps = {
  /** 並べるキャンペーン。 */
  items: readonly AdminCampaignRow[];
  /** 一覧の下に置くページ送り。 */
  pagination?: ReactNode;
};

/**
 * 停止を確認して送れるキャンペーン一覧。
 *
 * @remarks
 * **行と確認を繋ぐのがここの役目です。** 送信と結果と冪等キーは {@link useCampaignSuspension} から
 * 受け取り、ここでは持ちません。
 *
 * 確認はその行の結果が返ると成否によらず閉じ、結果は一覧の上に残ります。
 *
 * @param props - {@link SuspendableCampaignListProps} を参照。
 */
export function SuspendableCampaignList({ items, pagination }: SuspendableCampaignListProps) {
  const { answer, formAction, keyFor, reportListed, reportSuspended } = useCampaignSuspension();
  const {
    target: confirmation,
    confirm: open,
    dismiss,
  } = useConfirmationTarget<SuspendConfirmation>(
    answer.result,
    (current) => current.target.id === answer.row,
  );

  /**
   * 停止する行を受け取り、その行の試みの冪等キーとともに確認を開く。
   *
   * @param target - 停止する行
   */
  const confirm = useCallback(
    (target: AdminCampaignRow) => open({ target, idempotencyKey: keyFor(target.id) }),
    [keyFor, open],
  );

  useLayoutEffect(reportListed, [reportListed]);

  useEffect(() => {
    reportSuspended(items.filter((item) => item.suspendedAt !== null).map((item) => item.id));
  }, [items, reportSuspended]);

  return (
    <>
      <AdminCampaignTable items={items} onSuspend={confirm} pagination={pagination} />
      <CampaignSuspendDialog
        confirmation={confirmation}
        formAction={formAction}
        onDismiss={dismiss}
      />
    </>
  );
}
