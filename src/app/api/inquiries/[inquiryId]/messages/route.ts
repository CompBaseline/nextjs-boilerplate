import * as z from "zod/mini";

import { getEarlierMessages } from "@/adapters/server/api/inquiries";
import { verifySession } from "@/adapters/server/auth/session";
import { assertViewer } from "@/adapters/server/auth/viewer";
import { toCaughtErrorResponse, toErrorResponse } from "@/adapters/server/http/error-response";
import { toRawQuery } from "@/adapters/server/http/search-params";
import { ErrorKind } from "@/errors/error-kind";
import { isAdmin } from "@/model/authz";
import { parsePosition } from "@/model/inquiry/conversation";
import { toInquiryId } from "@/model/inquiry/inquiry";
import { parseViewer, SCREEN_VIEWER_HEADER } from "@/model/viewer";

/**
 * 任意の問い合わせの、以前の分の取得（運営）。
 *
 * @remarks
 * どの問い合わせでも名指しできるため、管理の役割をここで確かめます。画面を開いた人との比較を先に
 * するのは、人が替わっただけの要求に、権限が無いと答えないためです。
 */
export async function GET(
  request: Request,
  { params }: { readonly params: Promise<{ readonly inquiryId: string }> },
): Promise<Response> {
  const inquiryId = z.uuid().safeParse((await params).inquiryId);
  const before = parsePosition(toRawQuery(new URL(request.url).searchParams)["before"]);

  if (!inquiryId.success || before === undefined || before < 2) {
    return toErrorResponse(ErrorKind.INVALID_ARGUMENT);
  }

  try {
    await assertViewer(parseViewer(request.headers.get(SCREEN_VIEWER_HEADER)));

    const session = await verifySession();

    if (session === null) {
      return toErrorResponse(ErrorKind.UNAUTHENTICATED);
    }

    if (!isAdmin(session)) {
      return toErrorResponse(ErrorKind.PERMISSION_DENIED);
    }

    return Response.json({
      messages: await getEarlierMessages(toInquiryId(inquiryId.data), before),
    });
  } catch (error) {
    return toCaughtErrorResponse(error);
  }
}
