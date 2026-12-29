"use server";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { claimCampaignCoupon } from "@/adapters/server/api/campaigns";
import { reportUnsentFailure } from "@/adapters/server/http/unsent-failure";
import { reserve, sendRecorded } from "@/adapters/server/submission-record/submission-record";
import {
  COUPON_CLAIM,
  endSubmission,
  readContext,
  readTicket,
  reserveAgain,
  toReserveReply,
  toSendReply,
  UNREADABLE,
} from "@/app/recorded-submission";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import { COUPONS_PATH } from "@/features/coupons/facade/paths/paths";
import { CLAIM_CODE_FIELD } from "@/features/coupons/form-names";
import {
  CLAIM_CONFLICT,
  type ClaimCouponFormState,
  LONG_CODE_MESSAGE,
} from "@/features/coupons/form-state";
import {
  claimCodeOf,
  claimContentOf,
  parseClaimCouponForm,
} from "@/features/coupons/parse-claim-form";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import type {
  EndReply,
  ReserveReply,
  ScreenContext,
  SendReply,
  SubmissionSource,
  SubmissionTicket,
} from "@/model/submission-record";

/** 送信を解けなかったときの文言。入力ではなく読み込み直しへ導く。 */
const MALFORMED_MESSAGE = "受け取りを受け付けられませんでした。画面を読み込み直してください。";

/** 受け取れなかったときの文言。理由を区別しない（仕様 Failures）。 */
const REJECTED_CODE_MESSAGE = "このコードでは受け取れません。コードを確かめてください。";

/** 競合（409）の文言。読み込み直しへは導かず、待ってからの送り直しを促す（仕様 Failures）。 */
const IN_PROGRESS_MESSAGE =
  "受け取りの処理が終わっていません。少し待ってから一覧を確かめ、もう一度お試しください。";

/**
 * 受け取りを送る前に、入力を確かめて記録する。
 *
 * @param screen - 画面の前提
 * @param source - 受け取り欄から届いた入力。前の受け取りを確かめるなら、その照合値
 * @returns 記録した送信を指す値。止めたか断ったなら、その理由
 */
export async function reserveClaimAction(
  screen: ScreenContext,
  source: SubmissionSource,
): Promise<ReserveReply<ClaimCouponFormState>> {
  const context = readContext(screen);
  if (context === null) return UNREADABLE;
  if (!(source instanceof FormData)) {
    return reserveAgain(COUPON_CLAIM, context, source, COUPONS_PATH);
  }

  const parsed = parseClaimCouponForm(source);

  if (!parsed.ok) {
    return {
      status: "rejected",
      state:
        parsed.reason === "unreadable"
          ? failedActionState({ formError: MALFORMED_MESSAGE })
          : codeError(parsed.codeError),
    };
  }

  const reply = toReserveReply(
    await reserve(
      COUPON_CLAIM,
      { ...context, key: parsed.idempotencyKey },
      { content: claimContentOf(parsed.code), target: null },
    ),
    COUPONS_PATH,
  );

  return reply.status === "stopped" && reply.stop === "content-too-long"
    ? { status: "rejected", state: codeError(LONG_CODE_MESSAGE) }
    : reply;
}

/**
 * 記録したコードで、クーポンを 1 枚受け取る。
 *
 * @remarks
 * 成立したら一覧を取り直し、同じ画面に留まる。認証が切れていたら、この画面へ戻るログインへ
 * redirect する（仕様 Submission / Failures）。
 *
 * @param ticket - 記録した送信を指す値
 * @returns 受け取りの結果。止めたなら、その理由
 */
export async function sendClaimAction(
  ticket: SubmissionTicket,
): Promise<SendReply<ClaimCouponFormState>> {
  const recorded = readTicket(ticket);
  if (recorded === null) return UNREADABLE;

  const result = await sendRecorded<ClaimCouponFormState>(COUPON_CLAIM, recorded, {
    run: async (send, content) => {
      try {
        await claimCampaignCoupon(claimCodeOf(content), send);
      } catch (error) {
        unstable_rethrow(error);

        const state = claimFailureState(error);
        if (!send.isSent) reportUnsentFailure(COUPON_CLAIM.name, error);

        return state;
      }

      return succeededActionState(undefined);
    },
  });
  const reply = toSendReply(result, CLAIM_CONFLICT, COUPONS_PATH);

  if (reply.status === "completed") refresh();

  return reply;
}

/**
 * 結果の分からない受け取りを終わらせる。
 *
 * @param person - 画面を開いた人の照合値
 * @param refs - 画面が見せていた受け取り
 * @returns 終わらせた後の状態。止めたなら、その理由
 */
export async function endClaimAction(person: string, refs: readonly string[]): Promise<EndReply> {
  return endSubmission(COUPON_CLAIM, person, refs, COUPONS_PATH);
}

/**
 * コード欄の誤りを、画面へ返す状態にする。
 *
 * @param message - コード欄に出す文言
 * @returns コード欄だけに文言を持つ失敗
 */
function codeError(message: string): ClaimCouponFormState {
  return failedActionState({ fieldErrors: { [CLAIM_CODE_FIELD]: [message] } });
}

/**
 * 受け取りで投げられたエラーを、画面へ返す状態に写す。
 *
 * @remarks
 * 認証が切れていればログイン画面へ送るため、戻りません。
 *
 * @param error - 受け取りで投げられたエラー
 * @returns 受け取りの失敗。分類つき
 */
function claimFailureState(error: unknown): ClaimCouponFormState {
  const kind = findAppError(error)?.kind;

  if (kind === ErrorKind.UNAUTHENTICATED) {
    redirect(loginPath(COUPONS_PATH));
  }

  if (kind === ErrorKind.VALIDATION) {
    return failedActionState({
      fieldErrors: { [CLAIM_CODE_FIELD]: [REJECTED_CODE_MESSAGE] },
      kind: ErrorKind.VALIDATION,
    });
  }

  if (kind === ErrorKind.CONFLICT) {
    return failedActionState({ formError: IN_PROGRESS_MESSAGE, kind: ErrorKind.CONFLICT });
  }

  if (kind === ErrorKind.INVALID_ARGUMENT) {
    return failedActionState({ formError: MALFORMED_MESSAGE, kind: ErrorKind.INVALID_ARGUMENT });
  }

  return actionStateFromError(error);
}
