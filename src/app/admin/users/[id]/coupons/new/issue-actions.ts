import type { IssueCouponActions } from "@/features/admin/users/coupon-new/form-state";
import { endIssueAction, reserveIssueAction, sendIssueAction } from "../../../actions";

/**
 * 発行の Server Action を、画面の受給者に結び付ける。
 *
 * @param id - 画面の URL が名指しした受給者
 * @returns 認証が切れていたら、この受給者の画面へ戻す Server Action の組
 */
export function issueActionsFor(id: string): IssueCouponActions {
  return {
    reserve: reserveIssueAction.bind(null, id),
    send: sendIssueAction.bind(null, id),
    end: endIssueAction.bind(null, id),
  };
}
