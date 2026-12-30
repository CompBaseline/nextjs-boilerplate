import "server-only";

import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";

import { getAuthConfig } from "@/config/auth/auth.server";
import { type HeldContent, heldContentSchema } from "@/model/held-submission/held-value";

import { deriveSealKey, SEAL_HEADER } from "../auth/seal-key";
import { RESEND_LIMIT_MS } from "../submission-record/record-state";

const PURPOSE = "held-submission";

const payloadSchema = z.object({
  o: z.string(),
  t: z.string().nullable(),
  p: z.string(),
  k: z.string(),
  c: heldContentSchema,
  a: z.number(),
});

/** 封の中に入れる送信。 */
export type SealedSubmission = {
  readonly operation: string;
  readonly target: string | null;
  /** 人の照合値。 */
  readonly person: string;
  /** 送信のキー。 */
  readonly key: string;
  readonly content: HeldContent;
  /** 封をした時刻（ミリ秒）。 */
  readonly at: number;
};

/**
 * 送信を、画面へ渡せる文字列に封緘する。
 *
 * @param submission - 封をする送信
 * @returns 封
 */
export async function sealSubmission(submission: SealedSubmission): Promise<string> {
  const { operation, target, person, key, content, at } = submission;

  return new EncryptJWT({ o: operation, t: target, p: person, k: key, c: content, a: at })
    .setProtectedHeader(SEAL_HEADER)
    .encrypt(await sealKey());
}

/**
 * 封を開ける。
 *
 * @param seal - 封
 * @returns 封をした送信。開かなければ null で、理由は分けない
 * @throws 秘密の設定を読めないとき
 */
export async function unsealSubmission(seal: string): Promise<SealedSubmission | null> {
  const key = await sealKey();

  try {
    const { payload } = await jwtDecrypt(seal, key);
    const { o, t, p, k, c, a } = payloadSchema.parse(payload);

    return { operation: o, target: t, person: p, key: k, content: c, at: a };
  } catch {
    return null;
  }
}

/**
 * 送り直してよい期限を過ぎたかを決める。
 *
 * @param at - 封をした時刻（ミリ秒）
 * @param now - いまの時刻（ミリ秒）
 * @returns 過ぎていれば true
 */
export function isPastLimit(at: number, now: number): boolean {
  return now - at >= RESEND_LIMIT_MS;
}

/**
 * この用途だけの鍵を作る。
 *
 * @returns 封に使う鍵
 */
function sealKey(): Promise<Uint8Array> {
  return deriveSealKey(`${PURPOSE}:${getAuthConfig().sessionSecret}`);
}
