import { z } from "zod";
import type { FieldErrors } from "@/model/action-state";
import type { CouponBulkIssueDraft } from "@/model/coupon/coupon-bulk-issue";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import {
  BULK_ISSUE_CONFIRMED_VALUE,
  BULK_ISSUE_FORM_NAMES,
  type BulkIssueField,
} from "./form-state";
import { readBulkIssueDraft } from "./issue-content";

export type BulkIssueFormReading =
  | { readonly ok: true; readonly draft: CouponBulkIssueDraft; readonly idempotencyKey: string }
  | {
      readonly ok: false;
      readonly formError: string | null;
      readonly fieldErrors?: FieldErrors<BulkIssueField>;
    };

/**
 * 確認信号と冪等キーを要求し、発行条件を読み取る。
 * @param formData - 送られたフォーム
 * @returns 発行条件とキー、または全体・欄ごとの拒否
 */
export function parseBulkIssueForm(formData: FormData): BulkIssueFormReading {
  const idempotencyKey = z.uuid().safeParse(formData.get(IDEMPOTENCY_KEY_FIELD));
  const confirmed = formData.get(BULK_ISSUE_FORM_NAMES.confirmed) === BULK_ISSUE_CONFIRMED_VALUE;

  if (!idempotencyKey.success || !confirmed) {
    return {
      ok: false,
      formError: "送信の内容が揃っていません。画面を開き直してから、もう一度お試しください。",
    };
  }

  const reading = readBulkIssueDraft(formData);

  if (!reading.ok) {
    return {
      ok: false,
      formError: null,
      fieldErrors: Object.fromEntries(
        Object.entries(reading.errors).map(([field, message]) => [field, [message]]),
      ),
    };
  }

  return { ok: true, draft: reading.draft, idempotencyKey: idempotencyKey.data };
}
