import { z } from "zod";

import { toErrorResponse } from "@/adapters/server/http/error-response";
import { readJsonBody } from "@/adapters/server/http/json-request";
import { acknowledge } from "@/adapters/server/submission-record/submission-record";
import { ErrorKind } from "@/errors/error-kind";

const MAX_NOTICE_BYTES = 4 * 1024;

const noticeSchema = z.object({
  operation: z.string(),
  ref: z.string(),
  proof: z.string().optional(),
});

/**
 * 画面が操作の成立を見せたことを受け取り、送信の記録に書く。
 *
 * @remarks
 * 成立したと確かめられない知らせでは、記録を変えません。それも 204 で返します。
 *
 * 別の origin からの要求は `src/proxy.ts` が止めます。
 *
 * @param request - 見せた操作を載せた要求
 * @returns 本文の無い応答。本文を読めなければ、その理由の応答
 */
export async function POST(request: Request): Promise<Response> {
  const read = await readJsonBody(request, MAX_NOTICE_BYTES);
  if (!read.ok) return toErrorResponse(read.kind);

  const notice = noticeSchema.safeParse(read.value);
  if (!notice.success) return toErrorResponse(ErrorKind.INVALID_ARGUMENT);

  await acknowledge(notice.data);

  return new Response(null, { status: 204 });
}
