import { z } from "zod";

import type { ReviewSubmission } from "../../baseline/lib/review-comment.js";

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const version = z.object({ pointer: sha, sha }).nullable();

const reviewCall = z
  .object({
    key: z.string(),
    comments: z.array(
      z
        .object({
          path: z.string(),
          text: z.string().refine((text) => text.trim() !== ""),
          before: version,
          after: version,
        })
        .refine(({ before, after }) => before !== null || after !== null),
    ),
    accepted: z.array(
      z.object({ path: z.string(), before: sha.nullable(), after: sha.nullable() }),
    ),
  })
  .refine(({ comments, accepted }) => comments.length > 0 || accepted.length > 0);

const releaseCall = z.object({ opening: z.number() });

/** 投稿の要求。`key` は、開いている比較の鍵。 */
export type ReviewCall = ReviewSubmission & { readonly key: string };

/**
 * 投稿の要求を読む。
 *
 * @param body - 要求の本文
 * @returns 要求。送るものが無いか、空白だけのコメントや SHA でない版が 1 つでもあれば null
 */
export function readReviewCall(body: string | null): ReviewCall | null {
  return reviewCall.safeParse(parsed(body)).data ?? null;
}

/**
 * 片付けの要求を読む。
 *
 * @param body - 要求の本文
 * @returns 片付ける回の番号。読めなければ null
 */
export function readReleaseCall(body: string | null): number | null {
  return releaseCall.safeParse(parsed(body)).data?.opening ?? null;
}

/**
 * 本文を JSON として開く。
 *
 * @param body - 要求の本文
 * @returns 中身。開けなければ null
 */
function parsed(body: string | null): unknown {
  try {
    return JSON.parse(body ?? "");
  } catch {
    return null;
  }
}
