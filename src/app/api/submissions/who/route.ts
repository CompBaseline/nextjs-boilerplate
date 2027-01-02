import { guestReference } from "@/adapters/server/api/cart-session"; // sample:line
import { type CurrentViewer, readCurrentViewer } from "@/adapters/server/auth/session";
import { SESSION_ROLE } from "@/model/session";
import {
  parseViewedAs,
  parseViewer,
  SCREEN_VIEWER_AS_HEADER,
  SCREEN_VIEWER_ATTEMPT_HEADER,
  SCREEN_VIEWER_HEADER,
  SCREEN_VIEWER_VALID_FOR_HEADER,
  type ScreenViewer,
  type ViewedAs,
} from "@/model/viewer";

/** 401 に載せる認証方式。ブラウザーに入力を求めさせないよう、cookie で認証することだけを伝える。 */
const CHALLENGE = 'Cookie realm="session"';

/** session の失効より早く、答えを使えなくする間。cookie の寿命は秒未満を切り捨てるので、失効より先に消える。 */
const COOKIE_ROUNDING_MS = 1000;

/**
 * 画面を開いた人と、いまの人を比べる。
 *
 * @param viewer - 画面を開いた人
 * @param viewedAs - 画面の中身を、どの立場の人のものとして描いたか
 * @param attempt - 登録の画面なら、描かれたときの試行。届いていなければ null
 * @param current - いまの人
 * @returns 答えの status
 */
function compare(
  viewer: ScreenViewer,
  viewedAs: Exclude<ViewedAs, "guest">,
  attempt: string | null,
  current: CurrentViewer,
): number {
  if (viewer.kind !== "person") return 412;
  if (current.kind === "signed-out") return 401;
  if (current.kind === "unidentified" || current.reference !== viewer.reference) return 412;

  if (viewedAs === "registration") {
    if (attempt === null) return 409;
    if (current.kind === "member" || current.attempt !== attempt) return 403;
    if (current.isSettled) return 409; // sample:line

    return 204;
  }

  if (current.kind === "registering") return 409;

  return viewedAs === "admin" && current.role !== SESSION_ROLE.admin ? 403 : 204;
}

// sample:begin
/**
 * ログインしていない人として開いた画面が、いまも同じ人のものかを確かめる。
 *
 * @remarks
 * 登録の途中の人は、カートではログインしていない人として扱われるので、ここでも同じに扱います。
 *
 * @param viewer - 画面を開いた人
 * @param current - いまの人
 * @returns ログインしていない人か登録の途中の人で、同じカートか、カートを持たずに開いた画面なら 204。違えば 412
 */
async function compareGuest(viewer: ScreenViewer, current: CurrentViewer): Promise<number> {
  const isGuest =
    current.kind === "signed-out" || (current.kind === "registering" && !current.isSettled);
  if (viewer.kind !== "guest" || !isGuest) return 412;
  if (viewer.reference === null) return 204;

  return viewer.reference === (await guestReference()) ? 204 : 412;
}
// sample:end

/**
 * 画面を開いた人が、いまも同じ立場でログインしているかを答える。
 *
 * @remarks
 * 本文は空です。立場を付けて訊いた 204 には、そのログインの残り時間を、1 秒短くしてヘッダーで付けます。
 * ログインしていない人の画面への 204 には付けません。別の人がログインしていても、その人のことは返しません。
 *
 * | status | 意味 |
 * | --- | --- |
 * | 204 | 同じ人で、同じ立場のまま |
 * | 401 | 誰もログインしていない |
 * | 403 | 同じ人だが、その立場ではなくなった |
 * | 409 | 同じ人だが、その立場かどうかを、まだ言い切れない |
 * | 412 | 別の人か、誰かを言い切れない |
 *
 * 立場を載せない要求には、204 か 412 だけで答えます。
 *
 * @param request - 画面を開いた人の照合値と、立場を載せた要求
 * @returns 比べた結果。要求に立場があれば、応じた立場をヘッダーで返す
 */
export async function GET(request: Request): Promise<Response> {
  const viewer = parseViewer(request.headers.get(SCREEN_VIEWER_HEADER));
  const viewedAs = parseViewedAs(request.headers.get(SCREEN_VIEWER_AS_HEADER));
  const attempt = request.headers.get(SCREEN_VIEWER_ATTEMPT_HEADER);
  const current = await readCurrentViewer();

  if (viewedAs === null) {
    const isSame = compare(viewer, "person", null, current) === 204;

    return new Response(null, { status: isSame ? 204 : 412 });
  }

  // sample:replace-begin
  const status =
    viewedAs === "guest"
      ? await compareGuest(viewer, current)
      : compare(viewer, viewedAs, attempt, current);
  const expiresAt = viewedAs !== "guest" && "expiresAt" in current ? current.expiresAt : null;
  // sample:replace-with
  // = const status = compare(viewer, viewedAs, attempt, current);
  // = const expiresAt = "expiresAt" in current ? current.expiresAt : null;
  // sample:replace-end
  const headers = new Headers({ [SCREEN_VIEWER_AS_HEADER]: viewedAs });
  if (status === 401) headers.set("WWW-Authenticate", CHALLENGE);
  if (status === 204 && expiresAt !== null) {
    const validFor = expiresAt.getTime() - Date.now() - COOKIE_ROUNDING_MS;
    headers.set(SCREEN_VIEWER_VALID_FOR_HEADER, String(Math.max(validFor, 0)));
  }

  return new Response(null, { status, headers });
}
