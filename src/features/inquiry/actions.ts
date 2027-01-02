"use server";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { postMyInquiryMessage } from "@/adapters/server/api/inquiries";
import { checkHeld } from "@/adapters/server/held-submission/held-submission";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { unsentFailureState } from "@/adapters/server/http/unsent-failure";
import { findAppError, isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { loginPath } from "@/features/auth/facade/paths";
import {
  actionStateFromError,
  failedActionState,
  succeededActionState,
  withoutFailureKind,
} from "@/model/action-state";
import { type HeldReply, readHeldSeal, withHeldContent } from "@/model/held-submission/held-form";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { readViewerField } from "@/model/viewer";

import { INQUIRY_PATH } from "./facade/paths/paths";
import { INQUIRY_BODY_FIELD, INQUIRY_MESSAGE_OPERATION } from "./form-names";
import { parseInquiryMessageForm } from "./parse-message-form";

/** 送信された内容を解けなかったときの文言。 */
const MALFORMED_MESSAGE = "送信を受け付けられませんでした。画面を読み込み直してください。";

/**
 * 契約が本文を弾いたときの文言。
 *
 * @remarks
 * 契約は弾いた理由を返さないため、判っていること（本文が通らなかったこと）だけを書きます。
 */
const REJECTED_BODY_MESSAGE = "本文は受け付けられませんでした。入力し直してください。";

/**
 * 自分の問い合わせへ 1 通送る。
 *
 * @remarks
 * 送信が成立したら画面を取り直す（理由は[機能要件](../../../docs/spec/route/shop/mypage/inquiry/page.function.md)）。
 *
 * **認証が切れていたら、この画面へ戻る入り直しへ送ります。**
 *
 * **契約が本文を弾いたら、本文の項目の文言として返します。** 送る前の検証が弾いたときと同じ形で、
 * 送信欄はどちらで弾かれたかを知らずに入力欄へ紐づけて出せます。
 *
 * @param formData - 送信欄から届いたフォームの内容。
 * @returns 送信結果。成功時は値を持たず、失敗時は項目かフォーム全体の理由を持つ。認証が切れていた場合は
 * redirect するため戻らない。期限を過ぎていて送らなかったときは `expired`。
 */
export async function sendInquiryMessageAction(
  formData: FormData,
): Promise<HeldReply<void, typeof INQUIRY_BODY_FIELD>> {
  const submission = createSubmissionTally();

  try {
    const held = await checkHeld({
      operation: INQUIRY_MESSAGE_OPERATION,
      target: null,
      key: formData.get(IDEMPOTENCY_KEY_FIELD),
      seal: readHeldSeal(formData),
    });
    if (held.kind === "expired") return { status: "expired" };
    if (held.kind === "mismatched") return failedActionState({ formError: MALFORMED_MESSAGE });
    if (held.kind === "person-mismatch") {
      return withoutFailureKind(
        failedActionState({ formError: MALFORMED_MESSAGE, kind: ErrorKind.VIEWER_CHANGED }),
      );
    }

    const parsed = parseInquiryMessageForm(withHeldContent(held.content, formData, []));

    if (!parsed.ok) {
      return parsed.reason === "unreadable"
        ? failedActionState({ formError: MALFORMED_MESSAGE })
        : failedActionState({ fieldErrors: { [INQUIRY_BODY_FIELD]: [parsed.bodyError] } });
    }

    await postMyInquiryMessage(
      readViewerField(formData),
      parsed.body,
      parsed.idempotencyKey,
      submission.onAttempt,
    );
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(INQUIRY_PATH));

    if (submission.conclusion === "unsent") return unsentFailureState("inquiry.send", error);

    if (findAppError(error)?.kind === ErrorKind.VALIDATION) {
      return failedActionState({
        fieldErrors: { [INQUIRY_BODY_FIELD]: [REJECTED_BODY_MESSAGE] },
        kind: ErrorKind.VALIDATION,
      });
    }

    return actionStateFromError(error);
  }

  refresh();

  return succeededActionState(undefined);
}
