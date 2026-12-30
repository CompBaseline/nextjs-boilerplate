import * as z from "zod/mini";

import { INQUIRY_BODY_MAX_LENGTH } from "@/adapters/client/api/inquiry-limits";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { INQUIRY_BODY_FIELD } from "./form-names";
import { EMPTY_BODY_MESSAGE } from "./form-state";

/** 送信の内容を解いた結果。読めなかった項目は、そのまま項目の文言になる。 */
export type InquiryMessageFormResult =
  | { readonly ok: true; readonly body: string; readonly idempotencyKey: string }
  | { readonly ok: false; readonly reason: "unreadable" }
  | { readonly ok: false; readonly reason: "field"; readonly bodyError: string };

/** 本文を読んだ結果。 */
export type InquiryBodyResult =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly bodyError: string };

const TOO_LONG_MESSAGE = `本文は ${INQUIRY_BODY_MAX_LENGTH} 文字以内で入力してください。`;

/**
 * 送信された内容を、契約が受け付ける形へ解く。
 *
 * @remarks
 * **前後の空白は落とします。** 改行だけの送信を空として扱うためで、落とした結果が空になる本文は
 * 契約の下限に掛かる前にここで止めます。
 *
 * 長さは契約の上限をコードポイントで数えます。
 *
 * @param formData - 送信欄から届いたフォームの内容。
 * @returns 解いた結果。成功なら本文と冪等キー、失敗なら本文の項目エラー。
 */
export function parseInquiryMessageForm(formData: FormData): InquiryMessageFormResult {
  const idempotencyKey = z.uuid().safeParse(formData.get(IDEMPOTENCY_KEY_FIELD));

  if (!idempotencyKey.success) {
    return { ok: false, reason: "unreadable" };
  }

  const body = parseInquiryBody(formData);

  return body.ok
    ? { ok: true, body: body.body, idempotencyKey: idempotencyKey.data }
    : { ok: false, reason: "field", bodyError: body.bodyError };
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
export function parseInquiryBody(formData: FormData): InquiryBodyResult {
  const value = formData.get(INQUIRY_BODY_FIELD);
  const body = typeof value === "string" ? value.trim() : "";

  if (body === "") return { ok: false, bodyError: EMPTY_BODY_MESSAGE };
  if ([...body].length > INQUIRY_BODY_MAX_LENGTH) return { ok: false, bodyError: TOO_LONG_MESSAGE };

  return { ok: true, body };
}
