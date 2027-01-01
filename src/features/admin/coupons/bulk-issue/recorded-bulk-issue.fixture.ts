import {
  type RecordedActionsOptions,
  recordedActions,
} from "@/components/recorded-submission.fixture";
import type { DisclosedContent } from "@/model/submission-record";

import { BULK_ISSUE_CONFLICT, type BulkIssueActions, type BulkIssueState } from "./form-state";

/** 前の一括発行で選んだカテゴリの ID。 */
export const PREVIOUS_CATEGORY_ID = "0195f0c2-0000-7000-9000-0000000000c1";

/** 前の一括発行で送った条件と、送るときに出ていた名前。 */
export const PREVIOUS_TERMS: DisclosedContent = {
  content: [
    ["expiresAt", "2030-10-01T01:00:00.000Z"],
    ["discountKind", "rate"],
    ["discountValue", "20"],
    ["discountMaxAmount", "50"],
    ["scopeKind", "category"],
    ["scopeCategoryId", PREVIOUS_CATEGORY_ID],
  ],
  labels: [[`category:${PREVIOUS_CATEGORY_ID}`, "食品"]],
};

/**
 * サーバーを使わずに、一括発行の Server Action の組を作る。
 *
 * @param answer - 送信の結果を返す関数
 * @param options - 止める返事
 * @returns Server Action の組。結果が分からないままなら、前の一括発行の条件を返す
 */
export function recordedBulkIssue(
  answer: (formData: FormData) => Promise<BulkIssueState>,
  options: Omit<RecordedActionsOptions, "conflict" | "disclosed"> = {},
): BulkIssueActions {
  return recordedActions(answer, {
    conflict: BULK_ISSUE_CONFLICT,
    disclosed: PREVIOUS_TERMS,
    ...options,
  });
}
