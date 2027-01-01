"use server";

import { redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";

import { issueCoupon } from "@/adapters/server/api/coupons";
import { getManagedUser, withdrawUser } from "@/adapters/server/api/users";
import type { AttemptObserver } from "@/adapters/server/http/request";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { reportUnsentFailure } from "@/adapters/server/http/unsent-failure";
import { reserve, sendRecorded } from "@/adapters/server/submission-record/submission-record";
import {
  COUPON_ISSUE,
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
import { ADMIN_USER_LIST_PATH, adminUserCouponNewPath } from "@/features/admin/paths";
import {
  ISSUE_CONFLICT,
  ISSUE_RESEND_CONFLICT_MESSAGE,
  type IssueCouponState,
} from "@/features/admin/users/coupon-new/form-state";
import {
  notFoundStateOf,
  type RecipientReread,
  toIssueFieldErrors,
} from "@/features/admin/users/coupon-new/issue-rejection";
import {
  issueContentOf,
  parseIssueContent,
  parseIssueForm,
} from "@/features/admin/users/coupon-new/parse-issue-form";
import { WITHDRAW_FORM_NAMES } from "@/features/admin/users/list/form-names";
import type { WithdrawUserState } from "@/features/admin/users/list/form-state";
import {
  WITHDRAW_CONFLICT_MESSAGE,
  WITHDRAW_TARGET_LOST_MESSAGE,
} from "@/features/admin/users/list/form-state";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import type { CouponIssueDraft } from "@/model/coupon/coupon-issue-draft";
import { carryOpenSubmissions } from "@/model/open-submission";
import type {
  EndReply,
  ReserveReply,
  ScreenContext,
  SendReply,
  SubmissionSource,
  SubmissionTicket,
} from "@/model/submission-record";
import { toUserId, type UserId } from "@/model/user/user";
import { readViewerField } from "@/model/viewer";
import { assertAdmin, refusalOf } from "../assert-admin";

/** 退会させる利用者の識別子と呼び名。 */
type WithdrawTarget = NonNullable<WithdrawUserState["target"]>;

const INVALID_INPUT_MESSAGE =
  "入力内容を受け付けられませんでした。値引き・対象・期限の組み合わせを確認してください。";

/**
 * 利用者を 1 件退会させる。
 *
 * @remarks
 * 一覧を取り直させません（`docs/spec/route/admin/users/page.function.md#account-closure-is-irreversible`）。
 * `409` にだけ専用の文言を当てます。
 *
 * 呼び名を結果へ載せて返すのは、成立した時点でその行が一覧から消えていることがあるためです。
 *
 * @param previous - 直前の action state。
 * @param formData - 退会させる利用者の識別子と呼び名を積んだ送信内容。
 * @returns 送信結果を表す action state。
 */
export async function withdrawUserAction(
  previous: WithdrawUserState,
  formData: FormData,
): Promise<WithdrawUserState> {
  const target = readWithdrawTarget(formData);
  const submission = createSubmissionTally();
  const state = await withdraw(formData, target, submission.onAttempt);

  return carryOpenSubmissions(previous, { ...state, target }, formData, [
    { target: target?.id ?? null, conclusion: submission.conclusion },
  ]);
}

/**
 * 送信内容から、退会させる利用者を読む。
 *
 * @param formData - 送信内容
 * @returns 利用者。どちらかを読めなければ null
 */
function readWithdrawTarget(formData: FormData): WithdrawTarget | null {
  const id = formData.get(WITHDRAW_FORM_NAMES.userId);
  const name = formData.get(WITHDRAW_FORM_NAMES.userName);

  return typeof id !== "string" || id === "" || typeof name !== "string" || name === ""
    ? null
    : { id, name };
}

/**
 * 送信内容を確かめ、利用者を退会させる。
 *
 * @param formData - 送信内容
 * @param target - 退会させる利用者。読めなければ null
 * @param onAttempt - 試行ごとに、分かったことを受け取る関数
 * @returns 退会の結果
 */
async function withdraw(
  formData: FormData,
  target: WithdrawTarget | null,
  onAttempt: AttemptObserver,
): Promise<WithdrawUserState> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_USER_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return actionStateFromError(error);
  }

  if (target === null) {
    return failedActionState({ formError: WITHDRAW_TARGET_LOST_MESSAGE });
  }

  try {
    await withdrawUser(viewer, toUserId(target.id), onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_USER_LIST_PATH));

    if (findAppError(error)?.kind === ErrorKind.CONFLICT) {
      return failedActionState({
        formError: WITHDRAW_CONFLICT_MESSAGE,
        kind: ErrorKind.CONFLICT,
      });
    }

    return actionStateFromError(error);
  }

  return succeededActionState({ name: target.name });
}

/**
 * 送信が 404 になったあと、宛先の利用者を引き直す。
 *
 * @param recipient - 送った宛先
 * @param screenPath - 認証が切れていたときに戻す画面
 * @returns 引き直した結果
 */
async function rereadRecipient(recipient: UserId, screenPath: string): Promise<RecipientReread> {
  try {
    const user = await getManagedUser(recipient);

    return { kind: "found", deletedAt: user.deletedAt };
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(screenPath));

    return findAppError(error)?.kind === ErrorKind.NOT_FOUND
      ? { kind: "absent" }
      : { kind: "unreadable", failure: actionStateFromError(error) };
  }
}

/**
 * 発行を送る前に、管理者と入力を確かめて記録する。
 *
 * @remarks
 * **役割の判定は、送信内容を読めたかに関わらず先に行います。** 送信の口は画面を経ずに呼べる
 * ため、読めない送信への応答から先に役割の無い者へ返さないためです。
 *
 * 記録は layout、入力は page が描くので、描いたときの人が違うことがあります。違えば記録を始めません。
 *
 * @param pageId - 画面の URL が名指しした受給者。入り直した後に戻る先にだけ使う
 * @param screen - 画面の前提
 * @param source - 発行の確認が送った値。前の発行を確かめるなら、その照合値
 * @returns 記録した送信を指す値。止めたか断ったなら、その理由
 */
export async function reserveIssueAction(
  pageId: string,
  screen: ScreenContext,
  source: SubmissionSource,
): Promise<ReserveReply<IssueCouponState>> {
  const screenPath = issuePathOf(pageId);
  const context = readContext(screen);
  const stopped = context === null ? null : await stopFor(context.person, screenPath);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(screenPath);
  if (refusal !== null) return { status: "rejected", state: refusal };
  if (context === null) return UNREADABLE;
  if (!(source instanceof FormData)) {
    return reserveAgain(COUPON_ISSUE, context, source, screenPath);
  }

  const author = readViewerField(source);
  if (author.kind !== "person" || author.reference !== context.person) {
    return { status: "stopped", stop: "person-changed", view: null };
  }

  const parsed = parseIssueForm(source);
  if (!parsed.ok) {
    return {
      status: "rejected",
      state: failedActionState({ formError: parsed.formError, fieldErrors: parsed.fieldErrors }),
    };
  }

  return toReserveReply(
    await reserve(
      COUPON_ISSUE,
      { ...context, key: parsed.idempotencyKey },
      { content: issueContentOf(source), target: parsed.recipient },
    ),
    screenPath,
  );
}

/**
 * 管理者を確かめ、記録した内容で利用者 1 人にクーポンを 1 枚発行する。
 *
 * @remarks
 * 成立しても移らず、取り直しもしません（`docs/spec/route/admin/users/[id]/coupons/new/page.function.md#on-success-stay`）。
 * 404 は、宛先と範囲の対象のどちらに由来するかを言い分けて返します。
 *
 * @param pageId - 画面の URL が名指しした受給者。入り直した後に戻る先にだけ使う
 * @param ticket - 記録した送信を指す値
 * @returns 発行の結果。止めたなら、その理由
 */
export async function sendIssueAction(
  pageId: string,
  ticket: SubmissionTicket,
): Promise<SendReply<IssueCouponState>> {
  const screenPath = issuePathOf(pageId);
  const recorded = readTicket(ticket);
  const stopped = recorded === null ? null : await stopFor(recorded.person, screenPath);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(screenPath);
  if (recorded === null) return UNREADABLE;

  const result = await sendRecorded<IssueCouponState>(COUPON_ISSUE, recorded, {
    run: async (send, content) => {
      if (refusal !== null) return refusal;

      const issue = parseIssueContent(content);
      if (issue === null) {
        reportUnsentFailure(COUPON_ISSUE.name, new Error("記録した内容を読めません"));

        return failedActionState({ formError: null });
      }

      try {
        await issueCoupon(issue.recipient, issue.draft, send);
      } catch (error) {
        unstable_rethrow(error);

        const state = await issueFailureState(error, issue.recipient, issue.draft, screenPath);
        if (!send.isSent) reportUnsentFailure(COUPON_ISSUE.name, error);

        return state;
      }

      return succeededActionState(undefined);
    },
  });

  const reply = toSendReply(result, ISSUE_CONFLICT, screenPath);

  return refusal === null ? reply : toRoleRefused(reply);
}

/**
 * 管理者を確かめ、結果の分からない発行を終わらせる。
 *
 * @param pageId - 画面の URL が名指しした受給者。入り直した後に戻る先にだけ使う
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた発行
 * @returns 終わらせた後の状態。止めたなら、その理由
 */
export async function endIssueAction(
  pageId: string,
  person: string,
  refs: readonly string[],
): Promise<EndReply> {
  const screenPath = issuePathOf(pageId);
  const stopped = await stopFor(person, screenPath);
  if (stopped !== null) return stopped;

  const refusal = await refusalOf(screenPath);
  if (refusal !== null) return ROLE_REFUSED;

  return endSubmission(COUPON_ISSUE, person, refs, screenPath);
}

/**
 * 発行の画面のパスを組む。
 *
 * @param pageId - 画面の URL が名指しした受給者
 * @returns 発行の画面のパス。識別子として読めなければ、利用者一覧のパス
 */
function issuePathOf(pageId: unknown): string {
  const id = z.uuid().safeParse(pageId);

  return id.success ? adminUserCouponNewPath(toUserId(id.data)) : ADMIN_USER_LIST_PATH;
}

/**
 * 発行で投げられたエラーを、画面へ返す状態に写す。
 *
 * @remarks
 * 認証が切れていればログイン画面へ送るため、戻りません。
 *
 * @param error - 発行で投げられたエラー
 * @param recipient - 送った宛先
 * @param draft - 送った内容
 * @param screenPath - 認証が切れていたときに戻す画面
 * @returns 発行の失敗。分類つき
 */
async function issueFailureState(
  error: unknown,
  recipient: UserId,
  draft: CouponIssueDraft,
  screenPath: string,
): Promise<IssueCouponState> {
  if (isUnauthenticated(error)) redirect(loginPath(screenPath));

  const kind = findAppError(error)?.kind;

  if (kind === ErrorKind.NOT_FOUND) {
    return notFoundStateOf(draft.scope, () => rereadRecipient(recipient, screenPath));
  }

  if (kind === ErrorKind.CONFLICT) {
    return failedActionState({ formError: ISSUE_RESEND_CONFLICT_MESSAGE, kind });
  }

  if (kind === ErrorKind.VALIDATION) {
    const fieldErrors = toIssueFieldErrors(error);

    return Object.keys(fieldErrors).length > 0
      ? failedActionState({ formError: null, fieldErrors, kind })
      : failedActionState({ formError: INVALID_INPUT_MESSAGE, kind });
  }

  return actionStateFromError(error);
}
