import { z } from "zod";

import type { ReviewComment } from "../../baseline/lib/review-comment.js";

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const version = z.object({ pointer: sha, sha }).nullable();

const approvalCall = z.object({ key: z.string() });

const commentsCall = approvalCall.extend({
  comments: z
    .array(
      z.object({
        path: z.string(),
        text: z.string().refine((text) => text.trim() !== ""),
        before: version,
        after: version,
      }),
    )
    .min(1),
});

/** 承認の要求。 */
export type ApprovalCall = z.infer<typeof approvalCall>;

/** コメントを投稿する要求。 */
export type CommentsCall = { readonly key: string; readonly comments: readonly ReviewComment[] };

/**
 * 承認の要求を読む。
 *
 * @param body - 要求の本文
 * @returns 要求。読めなければ null
 */
export function readApprovalCall(body: string | null): ApprovalCall | null {
  return approvalCall.safeParse(parsed(body)).data ?? null;
}

/**
 * コメントを投稿する要求を読む。
 *
 * @param body - 要求の本文
 * @returns 要求。空白だけのコメントや、SHA でない版が 1 つでもあれば null
 */
export function readCommentsCall(body: string | null): CommentsCall | null {
  return commentsCall.safeParse(parsed(body)).data ?? null;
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
