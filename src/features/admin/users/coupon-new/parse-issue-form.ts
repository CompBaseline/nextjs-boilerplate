import { z } from "zod";

import type { FieldErrors } from "@/model/action-state";
import type { CouponIssueDraft } from "@/model/coupon/coupon-issue-draft";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { toUserId, type UserId } from "@/model/user/user";

import { COUPON_DISCOUNT_FORM_NAMES, readCouponDiscountValues } from "../../coupon-discount";
import { COUPON_SCOPE_FORM_NAMES, readCouponScopeValues } from "../../coupon-scope";
import { formDataOf, recordedFieldsOf } from "../../recorded-fields";
import { ISSUE_CONFIRMED_VALUE, ISSUE_FORM_NAMES } from "./form-names";
import { ISSUE_TARGET_LOST_MESSAGE, type IssueCouponField } from "./form-state";
import {
  type CouponIssueDraftReading,
  type IssueOwnValues,
  toCouponIssueDraft,
} from "./issue-rules";

export type IssueFormParseResult =
  | {
      readonly ok: true;
      readonly recipient: UserId;
      readonly draft: CouponIssueDraft;
      readonly idempotencyKey: string;
    }
  | {
      readonly ok: false;
      readonly recipient: UserId | null;
      readonly formError: string | null;
      readonly fieldErrors?: FieldErrors<IssueCouponField>;
    };

/**
 * 送られた値を文字列として読む。
 *
 * @param formData - 送られた値
 * @param name - 読む項目の名前
 * @returns 文字列の値。無いか文字列でなければ空
 */
function textOf(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

/**
 * 発行する内容の欄を読む。
 *
 * @param formData - 送られた値
 * @returns 発行する内容か、欄ごとの文言
 */
function readDraft(formData: FormData): CouponIssueDraftReading {
  const own: IssueOwnValues = {
    expiresAt: textOf(formData, ISSUE_FORM_NAMES.expiresAt),
    usableFrom: textOf(formData, ISSUE_FORM_NAMES.usableFrom),
    minPurchaseAmount: textOf(formData, ISSUE_FORM_NAMES.minPurchaseAmount),
  };

  return toCouponIssueDraft({
    own,
    discount: readCouponDiscountValues(formData),
    scope: readCouponScopeValues(formData),
  });
}

/**
 * 送られた発行の内容を読む。
 *
 * @remarks
 * 発行内容を読む前に、受給者と冪等キーの形式、および確認フォームが載せる印を検証します。
 * 受給者の初期値は画面が URL から組み立てます。
 *
 * @param formData - 確認の form が送った値
 * @returns 発行する内容と鍵か、欄ごとまたは全体の文言
 */
export function parseIssueForm(formData: FormData): IssueFormParseResult {
  const recipientField = z.uuid().safeParse(formData.get(ISSUE_FORM_NAMES.userId));
  const recipient = recipientField.success ? toUserId(recipientField.data) : null;
  const idempotencyKey = z.uuid().safeParse(formData.get(IDEMPOTENCY_KEY_FIELD));
  const confirmed = textOf(formData, ISSUE_FORM_NAMES.confirmed) === ISSUE_CONFIRMED_VALUE;

  if (recipient === null || !idempotencyKey.success || !confirmed) {
    return { ok: false, recipient, formError: ISSUE_TARGET_LOST_MESSAGE };
  }

  const reading = readDraft(formData);

  if (!reading.ok) {
    const fieldErrors: FieldErrors<IssueCouponField> = Object.fromEntries(
      Object.entries(reading.errors).map(([field, message]) => [field, [message]]),
    );

    return { ok: false, recipient, formError: null, fieldErrors };
  }

  return { ok: true, recipient, draft: reading.draft, idempotencyKey: idempotencyKey.data };
}

/** 記録に残す項目。値が空の項目は残さない。 */
const RECORDED_FIELDS: readonly string[] = [
  ISSUE_FORM_NAMES.userId,
  ISSUE_FORM_NAMES.expiresAt,
  ISSUE_FORM_NAMES.usableFrom,
  ISSUE_FORM_NAMES.minPurchaseAmount,
  ...Object.values(COUPON_DISCOUNT_FORM_NAMES),
  ...Object.values(COUPON_SCOPE_FORM_NAMES),
];

/**
 * 送信の記録に残す、宛先と発行する内容の項目を取り出す。
 *
 * @param formData - 確認の form が送った値
 * @returns 項目の名前と値
 */
export function issueContentOf(
  formData: FormData,
): readonly (readonly [name: string, value: string])[] {
  return recordedFieldsOf(formData, RECORDED_FIELDS);
}

/**
 * 送信の記録から、宛先と発行する内容を読む。
 *
 * @param content - 記録した項目
 * @returns 宛先と発行する内容。読めなければ null
 */
export function parseIssueContent(
  content: readonly (readonly [name: string, value: string])[],
): { readonly recipient: UserId; readonly draft: CouponIssueDraft } | null {
  const formData = formDataOf(content);
  const recipient = z.uuid().safeParse(formData.get(ISSUE_FORM_NAMES.userId));
  const reading = readDraft(formData);

  return recipient.success && reading.ok
    ? { recipient: toUserId(recipient.data), draft: reading.draft }
    : null;
}
