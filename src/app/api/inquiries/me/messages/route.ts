import { getMyEarlierMessages } from "@/adapters/server/api/inquiries";
import { assertViewer } from "@/adapters/server/auth/viewer";
import { toCaughtErrorResponse, toErrorResponse } from "@/adapters/server/http/error-response";
import { toRawQuery } from "@/adapters/server/http/search-params";
import { ErrorKind } from "@/errors/error-kind";
import { parsePosition } from "@/model/inquiry/conversation";
import { parseViewer, SCREEN_VIEWER_HEADER } from "@/model/viewer";

/**
 * 自分の問い合わせの、以前の分の取得。
 *
 * @remarks
 * 認証は取得そのものが要求します。ここで比べるのは、画面を開いた人といまの人だけです。
 */
export async function GET(request: Request): Promise<Response> {
  const before = parsePosition(toRawQuery(new URL(request.url).searchParams)["before"]);

  if (before === undefined || before < 2) {
    return toErrorResponse(ErrorKind.INVALID_ARGUMENT);
  }

  try {
    await assertViewer(parseViewer(request.headers.get(SCREEN_VIEWER_HEADER)));

    return Response.json({ messages: await getMyEarlierMessages(before) });
  } catch (error) {
    return toCaughtErrorResponse(error);
  }
}
