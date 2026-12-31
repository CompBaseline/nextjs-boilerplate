import type { ActionState } from "@/model/action-state";
import type { CouponBulkIssueResult } from "@/model/coupon/coupon-bulk-issue";
import type { ConflictMeaning } from "@/model/idempotency-key";
import type { RecordedActions } from "@/model/submission-record";
import type { CouponDiscountField } from "../../coupon-discount";
import type { CouponScopeField } from "../../coupon-scope";

export type BulkIssueField = "expiresAt" | CouponDiscountField | CouponScopeField;

export type BulkIssueState = ActionState<CouponBulkIssueResult, BulkIssueField>;

export type BulkIssueActions = RecordedActions<BulkIssueState>;

/** 一括発行の送信先が、競合（409）を何に充てているか。 */
export const BULK_ISSUE_CONFLICT = "in-progress-on-resend" satisfies ConflictMeaning;

export const BULK_ISSUE_EXPIRES_AT_LABEL = "有効期限";

export const BULK_ISSUE_FORM_NAMES = {
  expiresAt: "expiresAt",
  confirmed: "confirmed",
} as const;

/** 接続先へは送らない項目の名前。値は、対象に結び付けて記録に残す。 */
export const BULK_ISSUE_LABEL_NAMES = {
  /** 対象に選んだカテゴリか商品の、画面に出ていた名前。 */
  scopeName: "scopeName",
} as const;

export const BULK_ISSUE_CONFIRMED_VALUE = "bulk-issue-confirmed";

/**
 * 結果が分からないまま送り直した発行が、409 で拒まれたときの文言。
 *
 * @remarks
 * 前回の発行が成立していることがあるので、発行されていないとは言いません。
 */
export const BULK_ISSUE_RESEND_CONFLICT_MESSAGE =
  "前回の発行がまだ処理中か、受給対象の利用者が一括発行の上限を超えています。しばらくしてから、同じ内容でもう一度発行してください。";
