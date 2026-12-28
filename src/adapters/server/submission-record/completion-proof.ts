import "server-only";

import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";

import { getAuthConfig } from "@/config/auth/auth.server";

import { deriveSealKey, SEAL_HEADER } from "../auth/seal-key";

const LIFETIME = "10m";

/** 操作が成立したことの証拠。 */
export type CompletionProof = {
  readonly operation: string;
  readonly ref: string;
  readonly person: string;
  readonly receipt: string | null;
};

const proofSchema = z.object({
  operation: z.string(),
  ref: z.string(),
  person: z.string(),
  receipt: z.string().nullable(),
});

/**
 * 成立の証拠を、画面へ渡せる文字列に封緘する。
 *
 * @remarks
 * 寿命は短くする。URL に載ると、履歴に残る。
 *
 * @param proof - 証拠
 * @returns 封緘した文字列
 */
export async function sealProof(proof: CompletionProof): Promise<string> {
  return new EncryptJWT({ ...proof })
    .setProtectedHeader(SEAL_HEADER)
    .setExpirationTime(LIFETIME)
    .encrypt(await proofKey());
}

/**
 * 封緘した証拠を開ける。
 *
 * @param sealed - 画面から届いた文字列
 * @returns 証拠。開けないか、期限を過ぎていれば null
 */
export async function openProof(sealed: string): Promise<CompletionProof | null> {
  try {
    const { payload } = await jwtDecrypt(sealed, await proofKey());

    return proofSchema.parse(payload);
  } catch {
    return null;
  }
}

/**
 * 証拠の封緘だけに使う鍵を導く。
 *
 * @returns 鍵
 */
function proofKey(): Promise<Uint8Array> {
  return deriveSealKey(`submission-proof:${getAuthConfig().sessionSecret}`);
}
