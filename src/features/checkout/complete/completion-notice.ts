import { z } from "zod";
import { openProof } from "@/adapters/server/submission-record/completion-proof";
import { type RawSearchParams, singleValue } from "@/model/search-params";

import { COMPLETION_PROOF_PARAM } from "../paths";

/** 完了画面が見せる成立。 */
export type CompletionNotice = {
  readonly operation: string;
  readonly ref: string;
  readonly proof: string;
};

/**
 * 完了画面が見せる成立を、検索条件の証拠から読む。
 *
 * @param searchParams - route が受け取った検索条件
 * @param purchaseCode - 見せる購入
 * @returns 成立。証拠が無いか、別の購入の証拠なら null
 */
export async function readCompletionNotice(
  searchParams: RawSearchParams,
  purchaseCode: string,
): Promise<CompletionNotice | null> {
  const sealed = singleValue(z.string()).safeParse(searchParams[COMPLETION_PROOF_PARAM]);
  if (!sealed.success) return null;

  const proof = await openProof(sealed.data);

  return proof === null || proof.receipt !== purchaseCode
    ? null
    : { operation: proof.operation, ref: proof.ref, proof: sealed.data };
}
