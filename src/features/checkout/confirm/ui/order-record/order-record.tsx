"use client";

import type { ReactNode } from "react";

import { submissionRecordPorts } from "@/adapters/client/api/submissions";
import { SubmissionNotice } from "@/components/patterns/submission-notice/submission-notice";
import { SubmissionRecordProvider } from "@/components/use-recorded-submission";
import type { OpenedRecord } from "@/model/submission-record";
import type { PlaceOrderActions } from "../../../form-state";
import { ORDER_WORDS } from "../../../submission-words";
import { CHECKOUT_HEADING_ID } from "../../focus-target";

/** {@link OrderRecord} の props。 */
export type OrderRecordProps = {
  /** 操作の名前。サーバーが記録に使う名前。 */
  operation: string;
  /** 画面を開いたときの記録。人を言い切れなければ null。 */
  opened: OpenedRecord | null;
  /** 送信する Server Action の組。 */
  actions: PlaceOrderActions;
  /** 案内の下に描く木。 */
  children: ReactNode;
};

/**
 * 購入の記録を持ち、結果の分からない購入の案内を画面の中身の上に出す。中身を読めないときも残す。
 *
 * @see Storybook `Features/Checkout/Confirm/OrderRecord`
 */
export function OrderRecord({ operation, opened, actions, children }: OrderRecordProps) {
  return (
    <SubmissionRecordProvider
      actions={actions}
      opened={opened}
      operation={operation}
      ports={submissionRecordPorts}
    >
      <div className="flex flex-col gap-6">
        <SubmissionNotice headingId={CHECKOUT_HEADING_ID} words={ORDER_WORDS} />
        {children}
      </div>
    </SubmissionRecordProvider>
  );
}
