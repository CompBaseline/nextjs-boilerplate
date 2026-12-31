import type { CouponBulkIssueDraft } from "@/model/coupon/coupon-bulk-issue";
import type { RecordContent } from "@/model/submission-record";
import {
  COUPON_DISCOUNT_FORM_NAMES,
  readCouponDiscountValues,
  toMinorUnitAmount,
} from "../../coupon-discount";
import { COUPON_SCOPE_FORM_NAMES, readCouponScopeValues } from "../../coupon-scope";
import { formDataOf, recordedFieldsOf } from "../../recorded-fields";
import { BULK_ISSUE_FORM_NAMES, BULK_ISSUE_LABEL_NAMES } from "./form-state";
import { toBulkIssueDraft } from "./issue-rules";
import { clipScopeName, scopeNameKeyOf } from "./scope-name";

/** 記録に残す項目。値が空の項目は残さない。 */
const RECORDED_FIELDS: readonly string[] = [
  BULK_ISSUE_FORM_NAMES.expiresAt,
  ...Object.values(COUPON_DISCOUNT_FORM_NAMES),
  ...Object.values(COUPON_SCOPE_FORM_NAMES),
];

/**
 * 発行条件の欄を読む。
 *
 * @param formData - 送られたか、記録から戻したフォーム
 * @returns 発行条件、または欄ごとの誤り
 */
export function readBulkIssueDraft(formData: FormData): ReturnType<typeof toBulkIssueDraft> {
  const expiresAt = formData.get(BULK_ISSUE_FORM_NAMES.expiresAt);

  return toBulkIssueDraft({
    own: { expiresAt: typeof expiresAt === "string" ? expiresAt : "" },
    discount: readCouponDiscountValues(formData),
    scope: readCouponScopeValues(formData),
  });
}

/**
 * 送信の記録に残す、発行条件の項目を取り出す。
 *
 * @param formData - 送られたフォーム
 * @returns 項目の名前と値
 */
export function bulkIssueContentOf(formData: FormData): RecordContent {
  return recordedFieldsOf(formData, RECORDED_FIELDS);
}

/**
 * 前の一括発行の案内で見せる、対象の名前を取り出す。
 *
 * @remarks
 * 名前は対象の種類と ID に結び付けます。読む側は、どちらも合う名前だけを使います。
 *
 * @param formData - 送られたフォーム
 * @returns 対象から引く鍵と、縮めた名前。名前が無ければ空
 */
export function bulkIssueLabelsOf(formData: FormData): RecordContent {
  const key = scopeNameKeyOf(readCouponScopeValues(formData));

  return recordedFieldsOf(formData, Object.values(BULK_ISSUE_LABEL_NAMES)).map(
    ([, name]) => [key, clipScopeName(name)] as const,
  );
}

/**
 * 送信の記録から、発行条件を読み取る。
 *
 * @param content - 記録した項目
 * @returns 発行条件。読めなければ null
 */
export function parseBulkIssueContent(content: RecordContent): CouponBulkIssueDraft | null {
  const reading = readBulkIssueDraft(formDataOf(content));

  return reading.ok ? reading.draft : null;
}

/**
 * 送信の記録を、発行条件として読めるか。
 *
 * @param content - 記録した項目
 * @returns 読めれば true
 */
export function isReadableBulkIssue(content: RecordContent): boolean {
  return parseBulkIssueContent(content) !== null;
}

/**
 * 2 つの内容が、同じ発行条件か。
 *
 * @remarks
 * 書き方や項目の順が違っても、値引き、対象、期限が同じなら同じとみなします。
 *
 * @param recorded - 記録した項目
 * @param given - 比べる項目
 * @returns 同じなら true。どちらかを読めなければ false
 */
export function isSameBulkIssue(recorded: RecordContent, given: RecordContent): boolean {
  const [before, after] = [recorded, given].map(comparableOf);

  return before !== null && before === after;
}

/**
 * 発行条件を、書き方の違いを除いて比べられる文字列にする。
 *
 * @param content - 項目
 * @returns 比べる文字列。読めなければ null
 */
function comparableOf(content: RecordContent): string | null {
  const draft = parseBulkIssueContent(content);
  if (draft === null) return null;

  const { discount, expiresAt, scope } = draft;

  return JSON.stringify([
    discount.kind === "flat"
      ? ["flat", toMinorUnitAmount(discount.value)]
      : ["rate", trimmedDecimal(discount.value), discount.maxAmount],
    scope,
    expiresAt.getTime(),
  ]);
}

/**
 * 小数の末尾の 0 を落とす。
 *
 * @param value - 小数点を持つ decimal 文字列
 * @returns 末尾の 0 が無い文字列
 */
function trimmedDecimal(value: string): string {
  let end = value.length;
  while (value[end - 1] === "0") end -= 1;

  return value.slice(0, end);
}
