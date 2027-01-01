"use client";

import type { ReactNode } from "react";

import { submissionRecordPorts } from "@/adapters/client/api/submissions";
import { SubmissionNotice } from "@/components/patterns/submission-notice/submission-notice";
import { SubmissionRecordProvider } from "@/components/use-recorded-submission";
import type { OpenedRecord } from "@/model/submission-record";
import type { ClaimCouponActions } from "../../../form-state";
import { CLAIM_WORDS } from "../../../submission-words";
import { WALLET_HEADING_ID } from "../../focus-target";

/** {@link ClaimRecord} の props。 */
export type ClaimRecordProps = {
  /** 操作の名前。サーバーが記録に使う名前。 */
  operation: string;
  /** 画面を開いたときの記録。人を言い切れなければ null。 */
  opened: OpenedRecord | null;
  /** 送信する Server Action の組。 */
  actions: ClaimCouponActions;
  /** 案内の下に描く木。 */
  children: ReactNode;
};

/**
 * 受け取りの記録を持ち、結果の分からない受け取りの案内を画面の中身の上に出す。中身を読めないときも残す。
 *
 * @see Storybook `Features/Coupons/Wallet/ClaimRecord`
 */
export function ClaimRecord({ operation, opened, actions, children }: ClaimRecordProps) {
  return (
    <SubmissionRecordProvider
      actions={actions}
      opened={opened}
      operation={operation}
      ports={submissionRecordPorts}
    >
      <div className="flex flex-col gap-6">
        <SubmissionNotice headingId={WALLET_HEADING_ID} words={CLAIM_WORDS} />
        {children}
      </div>
    </SubmissionRecordProvider>
  );
}
