import { z } from "zod";
import type { FieldErrors } from "@/model/action-state";
import type { CouponBulkIssueDraft } from "@/model/coupon/coupon-bulk-issue";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { COUPON_DISCOUNT_FORM_NAMES, readCouponDiscountValues } from "../../coupon-discount";
import { COUPON_SCOPE_FORM_NAMES, readCouponScopeValues } from "../../coupon-scope";
import { formDataOf, recordedFieldsOf } from "../../recorded-fields";
import {
  BULK_ISSUE_CONFIRMED_VALUE,
  BULK_ISSUE_FORM_NAMES,
  type BulkIssueField,
} from "./form-state";
import { toBulkIssueDraft } from "./issue-rules";

export type BulkIssueFormReading =
  | { readonly ok: true; readonly draft: CouponBulkIssueDraft; readonly idempotencyKey: string }
  | {
      readonly ok: false;
      readonly formError: string | null;
      readonly fieldErrors?: FieldErrors<BulkIssueField>;
    };

/**
 * フォームの文字列欄を読み、文字列以外は未入力として扱う。
 * @param formData - 送られたフォーム
 * @param name - 読む欄の名前
 * @returns 文字列の値、または空文字
 */
function textOf(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/**
 * 発行条件の欄を読む。
 * @param formData - 送られたフォーム
 * @returns 発行条件、または欄ごとの誤り
 */
function readDraft(formData: FormData) {
  return toBulkIssueDraft({
    own: { expiresAt: textOf(formData, BULK_ISSUE_FORM_NAMES.expiresAt) },
    discount: readCouponDiscountValues(formData),
    scope: readCouponScopeValues(formData),
  });
}

/**
 * 確認信号と冪等キーを要求し、発行条件を読み取る。
 * @param formData - 送られたフォーム
 * @returns 発行条件とキー、または全体・欄ごとの拒否
 */
export function parseBulkIssueForm(formData: FormData): BulkIssueFormReading {
  const idempotencyKey = z.uuid().safeParse(formData.get(IDEMPOTENCY_KEY_FIELD));
  const confirmed =
    textOf(formData, BULK_ISSUE_FORM_NAMES.confirmed) === BULK_ISSUE_CONFIRMED_VALUE;

  if (!idempotencyKey.success || !confirmed) {
    return {
      ok: false,
      formError: "送信の内容が揃っていません。画面を開き直してから、もう一度お試しください。",
    };
  }

  const reading = readDraft(formData);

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

/** 記録に残す項目。値が空の項目は残さない。 */
const RECORDED_FIELDS: readonly string[] = [
  BULK_ISSUE_FORM_NAMES.expiresAt,
  ...Object.values(COUPON_DISCOUNT_FORM_NAMES),
  ...Object.values(COUPON_SCOPE_FORM_NAMES),
];

/**
 * 送信の記録に残す、発行条件の項目を取り出す。
 * @param formData - 送られたフォーム
 * @returns 項目の名前と値
 */
export function bulkIssueContentOf(
  formData: FormData,
): readonly (readonly [name: string, value: string])[] {
  return recordedFieldsOf(formData, RECORDED_FIELDS);
}

/**
 * 送信の記録から、発行条件を読み取る。
 * @param content - 記録した項目
 * @returns 発行条件。読めなければ null
 */
export function parseBulkIssueContent(
  content: readonly (readonly [name: string, value: string])[],
): CouponBulkIssueDraft | null {
  const reading = readDraft(formDataOf(content));

  return reading.ok ? reading.draft : null;
}
