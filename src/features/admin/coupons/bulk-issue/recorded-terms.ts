import { COUPON_SCOPE_NAME } from "@/model/coupon/coupon";
import { formatDateTime } from "@/model/datetime";
import type { DisclosedContent, SubmissionTerm } from "@/model/submission-record";
import { readCouponDiscountValues } from "../../coupon-discount";
import { type CouponScopeValues, readCouponScopeValues } from "../../coupon-scope";
import { discountDetail } from "../../coupon-summary";
import { formDataOf } from "../../recorded-fields";
import { parseBulkIssueContent } from "./issue-content";
import { scopeNameKeyOf } from "./scope-name";

/**
 * 記録した一括発行の条件を、前の一括発行の案内で見せる行にする。
 *
 * @remarks
 * 期限は、開いた端末によらず日本時間で出します。
 *
 * @param disclosed - 記録した内容と、送るときに出ていた名前
 * @returns 値引き、対象、期限の行。条件を読めなければ null
 */
export function bulkIssueTermsOf({
  content,
  labels,
}: DisclosedContent): readonly SubmissionTerm[] | null {
  const draft = parseBulkIssueContent(content);
  if (draft === null) return null;

  const fields = formDataOf(content);

  return [
    { term: "値引き", detail: discountDetail(readCouponDiscountValues(fields)) },
    {
      term: "値引きの対象",
      detail: recordedScopeDetail(readCouponScopeValues(fields), new Map(labels)),
    },
    { term: "有効期限（日本時間）", detail: formatDateTime(draft.expiresAt) },
  ];
}

/**
 * 記録した対象を、名前か ID で示す文にする。
 *
 * @param scope - 記録した対象
 * @param names - 対象から引く、送るときに出ていた名前
 * @returns 対象の文
 */
function recordedScopeDetail(scope: CouponScopeValues, names: ReadonlyMap<string, string>): string {
  const name = names.get(scopeNameKeyOf(scope));

  switch (scope.kind) {
    case "category":
      return `カテゴリ：${name ?? unknownName(scope.categoryId)}`;
    case "product":
      return `商品：${name ?? unknownName(scope.productId)}`;
    default:
      return COUPON_SCOPE_NAME.all;
  }
}

/**
 * 名前が残っていない対象を、ID で示す。
 *
 * @param id - 対象の ID
 * @returns 名前の代わりに出す文
 */
function unknownName(id: string): string {
  return `名前は分かりません（ID: ${id}）`;
}
