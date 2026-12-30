import * as z from "zod/mini";

import { INQUIRY_BODY_MAX_LENGTH } from "@/adapters/client/api/inquiry-limits";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { type InquiryId, toInquiryId } from "@/model/inquiry/inquiry";

import { REPLY_BODY_FIELD, REPLY_INQUIRY_ID_FIELD } from "./form-names";
import { REPLY_EMPTY_MESSAGE } from "./form-state";

/** 送信の内容を解いた結果。 */
export type AdminInquiryReplyFormResult =
  | {
      readonly ok: true;
      readonly inquiryId: InquiryId;
      readonly body: string;
      readonly idempotencyKey: string;
    }
  | { readonly ok: false; readonly reason: "unreadable" }
  | { readonly ok: false; readonly reason: "field"; readonly bodyError: string };

/** 本文を読んだ結果。 */
export type ReplyBodyResult =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly bodyError: string };

const TOO_LONG_MESSAGE = `本文は ${INQUIRY_BODY_MAX_LENGTH} 文字以内で入力してください。`;

/**
 * 送信された回答を、契約が受け付ける形へ解く。
 *
 * @remarks
 * **回答先は画面が載せたものを使います。** サーバ側では決められません（同 feature の
 * [README](./README.md)）。
 *
 * 前後の空白と長さの扱いは利用者側の送信と同じです。同じ契約の同じ項目を、役割ごとに違う
 * 規則で受けないためです。
 *
 * @param formData - 送信された form data。
 * @returns 解けた回答、または検証エラー。
 */
export function parseAdminInquiryReplyForm(formData: FormData): AdminInquiryReplyFormResult {
  const idempotencyKey = z.uuid().safeParse(formData.get(IDEMPOTENCY_KEY_FIELD));
  const inquiryId = z.uuid().safeParse(formData.get(REPLY_INQUIRY_ID_FIELD));

  if (!idempotencyKey.success || !inquiryId.success) {
    return { ok: false, reason: "unreadable" };
  }

  const body = parseReplyBody(formData);

  if (!body.ok) {
    return { ok: false, reason: "field", bodyError: body.bodyError };
  }

  return {
    ok: true,
    inquiryId: toInquiryId(inquiryId.data),
    body: body.body,
    idempotencyKey: idempotencyKey.data,
  };
}

/**
 * 送信の内容から本文を読む。
 *
 * @remarks
 * 画面も、封を頼む前に同じ読み取りを通します。
 *
 * @param formData - 送信の内容
 * @returns 前後の空白を落とした本文。送れなければ、項目の文言
 */
export function parseReplyBody(formData: FormData): ReplyBodyResult {
  const value = formData.get(REPLY_BODY_FIELD);
  const body = typeof value === "string" ? value.trim() : "";

  if (body === "") return { ok: false, bodyError: REPLY_EMPTY_MESSAGE };
  if ([...body].length > INQUIRY_BODY_MAX_LENGTH) return { ok: false, bodyError: TOO_LONG_MESSAGE };

  return { ok: true, body };
}
