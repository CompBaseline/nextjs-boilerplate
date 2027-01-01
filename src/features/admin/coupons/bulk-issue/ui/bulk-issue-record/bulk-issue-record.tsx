"use client";

import type { ReactNode } from "react";

import { submissionRecordPorts } from "@/adapters/client/api/submissions";
import { SubmissionNotice } from "@/components/patterns/submission-notice/submission-notice";
import { SubmissionRecordProvider } from "@/components/use-recorded-submission";
import type { OpenedRecord } from "@/model/submission-record";

import { BULK_ISSUE_HEADING_ID } from "../../focus-target";
import type { BulkIssueActions } from "../../form-state";
import { bulkIssueTermsOf } from "../../recorded-terms";
import { BULK_ISSUE_WORDS } from "../../submission-words";

/** {@link BulkIssueRecord} の props。 */
export type BulkIssueRecordProps = {
  /** 操作の名前。サーバーが記録に使う名前。 */
  operation: string;
  /** 画面を開いたときの記録。人を言い切れなければ null。 */
  opened: OpenedRecord | null;
  /** 送信する Server Action の組。 */
  actions: BulkIssueActions;
  /** 案内の下に描く木。 */
  children: ReactNode;
};

/**
 * 一括発行の記録を持ち、結果の分からない一括発行の案内を画面の中身の上に出す。中身を読めないときも残す。
 *
 * @see Storybook `Features/Admin/Coupons/BulkIssue/BulkIssueRecord`
 */
export function BulkIssueRecord({ operation, opened, actions, children }: BulkIssueRecordProps) {
  return (
    <SubmissionRecordProvider
      actions={actions}
      opened={opened}
      operation={operation}
      ports={submissionRecordPorts}
      readTerms={bulkIssueTermsOf}
    >
      <div className="flex flex-col gap-6">
        <SubmissionNotice headingId={BULK_ISSUE_HEADING_ID} words={BULK_ISSUE_WORDS} />
        {children}
      </div>
    </SubmissionRecordProvider>
  );
}
