"use server";

import { refresh } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";

import { postInquiryReply } from "@/adapters/server/api/inquiries";
import { checkHeld } from "@/adapters/server/held-submission/held-submission";
import { createSubmissionTally } from "@/adapters/server/http/submission-tally";
import { unsentFailureState } from "@/adapters/server/http/unsent-failure";
import { isUnauthenticated } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  INQUIRY_REPLY_OPERATION,
  REPLY_BODY_FIELD,
  REPLY_INQUIRY_ID_FIELD,
} from "@/features/admin/inquiries/form-names";
import { REPLY_MALFORMED_MESSAGE } from "@/features/admin/inquiries/form-state";
import { parseAdminInquiryReplyForm } from "@/features/admin/inquiries/parse-reply-form";
import { ADMIN_INQUIRY_LIST_PATH } from "@/features/admin/paths";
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
import { assertAdmin } from "../assert-admin";

/**
 * 問い合わせへ回答を 1 通送る。
 *
 * @remarks
 * **回答先は送信が名指しします。** 運営は複数の問い合わせを行き来するため、「いま開いているもの」
 * をサーバ側で決められません。名指しできる以上、役割の確認をこの口の内側で済ませます —— 画面が
 * 保護されていることは、action が保護されていることを意味しません。
 *
 * 送信の後に開いている 1 件だけを取り直します。一覧は購読が知らせます。
 *
 * @param formData - 回答フォームの送信内容。
 * @returns 送信結果を表す action state。期限を過ぎていて送らなかったときは `expired`。
 */
export async function replyInquiryAction(
  formData: FormData,
): Promise<HeldReply<void, typeof REPLY_BODY_FIELD>> {
  const viewer = readViewerField(formData);

  try {
    await assertAdmin(ADMIN_INQUIRY_LIST_PATH, viewer);
  } catch (error) {
    unstable_rethrow(error);

    return unsentFailureState("inquiry.reply", error);
  }

  const inquiryId = formData.get(REPLY_INQUIRY_ID_FIELD);

  const submission = createSubmissionTally();

  try {
    const held = await checkHeld({
      operation: INQUIRY_REPLY_OPERATION,
      target: typeof inquiryId === "string" ? inquiryId : null,
      key: formData.get(IDEMPOTENCY_KEY_FIELD),
      seal: readHeldSeal(formData),
    });
    if (held.kind === "expired") return { status: "expired" };
    if (held.kind === "mismatched") {
      return failedActionState({ formError: REPLY_MALFORMED_MESSAGE });
    }
    if (held.kind === "person-mismatch") {
      return withoutFailureKind(
        failedActionState({ formError: REPLY_MALFORMED_MESSAGE, kind: ErrorKind.VIEWER_CHANGED }),
      );
    }

    const parsed = parseAdminInquiryReplyForm(
      withHeldContent(held.content, formData, [REPLY_INQUIRY_ID_FIELD]),
    );

    if (!parsed.ok) {
      return parsed.reason === "unreadable"
        ? failedActionState({ formError: REPLY_MALFORMED_MESSAGE })
        : failedActionState({ fieldErrors: { [REPLY_BODY_FIELD]: [parsed.bodyError] } });
    }

    await postInquiryReply(
      viewer,
      parsed.inquiryId,
      parsed.body,
      parsed.idempotencyKey,
      submission.onAttempt,
    );
  } catch (error) {
    unstable_rethrow(error);

    if (isUnauthenticated(error)) redirect(loginPath(ADMIN_INQUIRY_LIST_PATH));

    if (submission.conclusion === "unsent") return unsentFailureState("inquiry.reply", error);

    return actionStateFromError(error);
  }

  refresh();

  return succeededActionState(undefined);
}
