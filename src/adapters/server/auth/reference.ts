import "server-only";

import { base64url } from "jose";

import { getAuthConfig } from "@/config/auth/auth.server";

import { deriveSealKey } from "./seal-key";

/** 照合値の長さ。 */
const REFERENCE_LENGTH = 22;

/**
 * 元の値を読み取れない照合値を作る。
 *
 * @remarks
 * 比べるのは、同じ用途で作った照合値どうしだけ。セッションの秘密を替えると、前に作った照合値とは合わなくなる。
 *
 * @param purpose - 用途の名前
 * @param parts - 照合する値の組
 * @returns 照合値
 */
export async function deriveReference(purpose: string, parts: readonly string[]): Promise<string> {
  const secret = await deriveSealKey(`${purpose}:${getAuthConfig().sessionSecret}`);
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(JSON.stringify(parts)),
  );

  return base64url.encode(new Uint8Array(signature)).slice(0, REFERENCE_LENGTH);
}
