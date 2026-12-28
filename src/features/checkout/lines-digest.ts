import { compareText } from "@/model/compare-text";

import type { ShownLine } from "./shown-lines";

/**
 * 購入に載る明細の、照合だけに使う値を求める。並び順では変わらない。
 *
 * @param lines - 購入に載る明細
 * @returns 照合値
 */
export async function linesDigestOf(lines: readonly ShownLine[]): Promise<string> {
  const spelled = lines
    .map(({ productId, unitPrice, quantity }) => JSON.stringify([productId, unitPrice, quantity]))
    .sort(compareText)
    .join();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(spelled));

  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
