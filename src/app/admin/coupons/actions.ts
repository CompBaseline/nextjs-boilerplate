"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import { bulkIssueCoupons } from "@/adapters/server/api/coupons";
import { reportUnsentFailure } from "@/adapters/server/http/unsent-failure";
import { reserve, sendRecorded } from "@/adapters/server/submission-record/submission-record";
import {
  COUPON_BULK_ISSUE,
  endSubmission,
  ROLE_REFUSED,
  readContext,
  readTicket,
  reserveAgain,
  stopFor,
  toReserveReply,
  toRoleRefused,
  toSendReply,
  UNREADABLE,
} from "@/app/recorded-submission";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  BULK_ISSUE_CONFLICT,
  type BulkIssueState,
} from "@/features/admin/coupons/bulk-issue/form-state";
import {
  bulkIssueContentOf,
  bulkIssueLabelsOf,
  parseBulkIssueContent,
} from "@/features/admin/coupons/bulk-issue/issue-content";
import {
  bulkIssueMissingScopeErrors,
  bulkIssueValidationErrors,
} from "@/features/admin/coupons/bulk-issue/issue-rejection";
import { parseBulkIssueForm } from "@/features/admin/coupons/bulk-issue/parse-issue-form";
import { ADMIN_BULK_ISSUE_PATH } from "@/features/admin/paths";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import type { CouponBulkIssueDraft } from "@/model/coupon/coupon-bulk-issue";
import type {
  EndReply,
  ReserveReply,
  ScreenContext,
  SendReply,
  SubmissionSource,
  SubmissionTicket,
} from "@/model/submission-record";
import { refusalOf } from "../assert-admin";

/**
 * 一括発行を送る前に、管理者と入力を確かめて記録する。
 *
 * @param screen - 画面の前提
 * @param source - 確認から送られた入力。前の一括発行を確かめるなら、その照合値
 * @returns 記録した送信を指す値。止めたか断ったなら、その理由
 */
export async function reserveBulkIssueAction(
  screen: ScreenContext,
  source: SubmissionSource,
): Promise<ReserveReply<BulkIssueState>> {
  const context = readContext(screen);
  const stopped = context === null ? null : await stopFor(context.person, ADMIN_BULK_ISSUE_PATH);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(ADMIN_BULK_ISSUE_PATH);
  if (refusal !== null) return { status: "rejected", state: refusal };
  if (context === null) return UNREADABLE;
  if (!(source instanceof FormData)) {
    return reserveAgain(COUPON_BULK_ISSUE, context, source, ADMIN_BULK_ISSUE_PATH);
  }

  const parsed = parseBulkIssueForm(source);
  if (!parsed.ok) {
    return {
      status: "rejected",
      state: failedActionState({ formError: parsed.formError, fieldErrors: parsed.fieldErrors }),
    };
  }

  return toReserveReply(
    await reserve(
      COUPON_BULK_ISSUE,
      { ...context, key: parsed.idempotencyKey },
      { content: bulkIssueContentOf(source), labels: bulkIssueLabelsOf(source), target: null },
    ),
    ADMIN_BULK_ISSUE_PATH,
  );
}

/**
 * 管理者を確かめ、記録した内容で一括発行する。
 *
 * @param ticket - 記録した送信を指す値
 * @returns 発行の結果。止めたなら、その理由
 */
export async function sendBulkIssueAction(
  ticket: SubmissionTicket,
): Promise<SendReply<BulkIssueState>> {
  const recorded = readTicket(ticket);
  const stopped = recorded === null ? null : await stopFor(recorded.person, ADMIN_BULK_ISSUE_PATH);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(ADMIN_BULK_ISSUE_PATH);
  if (recorded === null) return UNREADABLE;

  const result = await sendRecorded<BulkIssueState>(COUPON_BULK_ISSUE, recorded, {
    run: async (send, content) => {
      if (refusal !== null) return refusal;

      const draft = parseBulkIssueContent(content);
      if (draft === null) {
        reportUnsentFailure(COUPON_BULK_ISSUE.name, new Error("記録した内容を読めません"));

        return failedActionState({ formError: null });
      }

      try {
        return succeededActionState(await bulkIssueCoupons(draft, send));
      } catch (error) {
        unstable_rethrow(error);

        const state = bulkIssueFailureState(error, draft);
        if (!send.isSent) reportUnsentFailure(COUPON_BULK_ISSUE.name, error);

        return state;
      }
    },
  });

  const reply = toSendReply(result, BULK_ISSUE_CONFLICT, ADMIN_BULK_ISSUE_PATH);

  return refusal === null ? reply : toRoleRefused(reply);
}

/**
 * 管理者を確かめ、結果の分からない一括発行を終わらせる。
 *
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた一括発行
 * @returns 終わらせた後の状態。止めたなら、その理由
 */
export async function endBulkIssueAction(
  person: string,
  refs: readonly string[],
): Promise<EndReply> {
  const stopped = await stopFor(person, ADMIN_BULK_ISSUE_PATH);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(ADMIN_BULK_ISSUE_PATH);
  if (refusal !== null) return ROLE_REFUSED;

  return endSubmission(COUPON_BULK_ISSUE, person, refs, ADMIN_BULK_ISSUE_PATH);
}

/**
 * 一括発行で投げられたエラーを、画面へ返す状態に写す。
 *
 * @remarks
 * 認証が切れていればログイン画面へ送るため、戻りません。
 *
 * @param error - 一括発行で投げられたエラー
 * @param draft - 送った条件
 * @returns 一括発行の失敗。分類つき
 */
function bulkIssueFailureState(error: unknown, draft: CouponBulkIssueDraft): BulkIssueState {
  if (isUnauthenticated(error)) redirect(loginPath(ADMIN_BULK_ISSUE_PATH));

  const kind = findAppError(error)?.kind;

  switch (kind) {
    case ErrorKind.CONFLICT:
      return failedActionState({
        formError: "受給対象の利用者が一括発行の上限を超えています。発行は行われていません。",
        kind,
      });
    case ErrorKind.NOT_FOUND: {
      const fieldErrors = bulkIssueMissingScopeErrors(draft.scope);

      return fieldErrors === null
        ? failedActionState({
            formError: "対象が見つかりませんでした。発行は行われていません。",
            kind,
          })
        : failedActionState({ formError: null, fieldErrors, kind });
    }
    case ErrorKind.VALIDATION: {
      const fieldErrors = bulkIssueValidationErrors(error);

      return Object.keys(fieldErrors).length === 0
        ? failedActionState({
            formError:
              "入力内容を受け付けられませんでした。値引き・対象・有効期限を確認してください。",
            kind,
          })
        : failedActionState({ formError: null, fieldErrors, kind });
    }
    default:
      return actionStateFromError(error);
  }
}
