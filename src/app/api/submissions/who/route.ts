import { identifyPerson } from "@/adapters/server/auth/session";
import { SCREEN_VIEWER_HEADER } from "@/model/submission-record";

/**
 * 画面を開いた人が、いまもログインしているかを答える。
 *
 * @remarks
 * 答えは status だけで、いまの人の照合値は返しません。
 *
 * @param request - 画面を開いた人の照合値を載せた要求
 * @returns 同じ人なら 204。別の人か、ログインしていないか、誰かを言い切れなければ 412
 */
export async function GET(request: Request): Promise<Response> {
  const signedIn = await identifyPerson();
  const isSame =
    signedIn.kind === "identified" &&
    signedIn.reference === request.headers.get(SCREEN_VIEWER_HEADER);

  return new Response(null, {
    status: isSame ? 204 : 412,
    headers: { "Cache-Control": "no-store" },
  });
}
