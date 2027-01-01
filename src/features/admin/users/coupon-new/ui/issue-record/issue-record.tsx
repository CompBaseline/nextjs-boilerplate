"use client";

import type { ReactNode } from "react";

import { submissionRecordPorts } from "@/adapters/client/api/submissions";
import { SubmissionNotice } from "@/components/patterns/submission-notice/submission-notice";
import { SubmissionRecordProvider } from "@/components/use-recorded-submission";
import type { OpenedRecord } from "@/model/submission-record";

import { COUPON_NEW_HEADING_ID } from "../../focus-target";
import type { IssueCouponActions } from "../../form-state";
import { ISSUE_WORDS } from "../../submission-words";

/** {@link IssueRecord} の props。 */
export type IssueRecordProps = {
  /** 操作の名前。サーバーが記録に使う名前。 */
  operation: string;
  /** 画面を開いたときの記録。人を言い切れなければ null。 */
  opened: OpenedRecord | null;
  /** 送信する Server Action の組。 */
  actions: IssueCouponActions;
  /** 画面の URL が名指しした受給者。 */
  target: string;
  /** 案内の下に描く木。 */
  children: ReactNode;
};

/**
 * 発行の記録を持ち、結果の分からない発行の案内を画面の中身の上に出す。受給者を読めないときも残す。
 *
 * @see Storybook `Features/Admin/Users/CouponNew/IssueRecord`
 */
export function IssueRecord({ operation, opened, actions, target, children }: IssueRecordProps) {
  return (
    <SubmissionRecordProvider
      actions={actions}
      opened={opened}
      operation={operation}
      ports={submissionRecordPorts}
      target={target}
    >
      <div className="flex flex-col gap-6">
        <SubmissionNotice headingId={COUPON_NEW_HEADING_ID} words={ISSUE_WORDS} />
        {children}
      </div>
    </SubmissionRecordProvider>
  );
}
