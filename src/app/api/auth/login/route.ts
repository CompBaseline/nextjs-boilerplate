import { getSessionResolver } from "@/adapters/server/auth/resolver";
import {
  assertAuthorizationAllowed,
  browserAttemptContext,
  matchesLocalAuthOrigin,
  ownedSignInEnabled,
  prepareBrowserAttempt,
  storeTransaction,
} from "@/adapters/server/auth/session";
import { CookieTooLargeError } from "@/adapters/server/auth/session-cookie";
import {
  advanceSessionBinding,
  beginBrowserAttempt,
  currentSessionBinding,
} from "@/adapters/server/auth/sign-in-attempt";
import { redirectToPath } from "@/adapters/server/http/path-redirect";
import { notSavedLoginPath, unavailableLoginPath } from "@/features/auth/facade/login-notice";
import { loginPath } from "@/features/auth/facade/paths";
import { getLogger, reportQuietly } from "@/logging/logging.server";
import { toSignInReturnUrl } from "@/model/return-url";
import { SIGN_IN_FIELD } from "@/model/sign-in-form";

/**
 * 所有ログインが有効なブラウザで連携ログインの開始条件を確認する。
 * @param request - 連携ログインの開始要求
 * @param url - 開始要求の URL
 * @param login - 準備後や試行切れのときに戻す画面
 * @returns 開始した試行、または連携先への遷移を止める応答
 */
async function prepareFederation(request: Request, url: URL, login: string) {
  if (!matchesLocalAuthOrigin(request) || request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  const browser = await prepareBrowserAttempt();
  if (browser === null) return new Response(null, { status: 503 });
  if (url.searchParams.get(SIGN_IN_FIELD.PREPARE) === "1") return redirectToPath(login, 302);
  const state = await browserAttemptContext();
  if (state?.stage === "pending") return redirectToPath("/onboarding", 302);
  const key = url.searchParams.get(SIGN_IN_FIELD.FORM_KEY);
  if (key === null) return redirectToPath(login, 302);
  return beginBrowserAttempt(browser, "federation", key) ?? redirectToPath(login, 302);
}

/**
 * 認可要求を組み立て、IdP へ送り出す。
 *
 * @remarks
 * 認可要求の組み立てと一時状態の保管を画面側に置くと、client のコードが PKCE の検証子に
 * 触れることになります。だから画面が持つのは「ここへ送る」だけです。
 *
 * 送り先が借り物の画面になるのは、既定の Resolver が federation の経路を採っているためです。
 * 所有画面へ移す形では、資格情報を受け取るのが `/login` になり、ここは中継する側へ変わります。
 *
 * 復帰先は認可の開始時に検証してから一時状態へ渡します。コールバックはその状態から復帰先を読み直し、
 * 遷移を返す直前にも検証します（`../callback/route.ts`）。
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const suppliedReturnUrl = url.searchParams.get(SIGN_IN_FIELD.RETURN_URL);
  const returnUrl = toSignInReturnUrl(suppliedReturnUrl);

  const login = loginPath(suppliedReturnUrl === null ? null : returnUrl);
  const binding = ownedSignInEnabled() ? await prepareFederation(request, url, login) : undefined;
  if (binding instanceof Response) return binding;

  try {
    const { authorizationUrl, transaction } =
      await getSessionResolver().startAuthorization(returnUrl);

    if (binding !== undefined && !currentSessionBinding(binding, "federation"))
      return redirectToPath(login, 302);
    assertAuthorizationAllowed(authorizationUrl);
    await storeTransaction({
      ...transaction,
      hasReturnUrl: suppliedReturnUrl !== null,
      ...(binding === undefined ? {} : { binding }),
    });

    return Response.redirect(authorizationUrl, 302);
  } catch (cause) {
    // 試行を途中の段階に残すと、ログイン画面が入力を出さず、やり直せない。
    if (binding !== undefined) advanceSessionBinding(binding, "federation", "idle");
    if (cause instanceof CookieTooLargeError) {
      reportQuietly(() =>
        getLogger().warn("ログインの状態を保存できませんでした", { cause: String(cause) }),
      );
      return redirectToPath(notSavedLoginPath(), 302);
    }
    // 認可要求の組み立て、送り先の確認、一時状態の保管のどれが落ちても、認証は始まっていない。
    // ここで例外を外へ出すと利用者には本文の無い 500 だけが残り、戻る手段が無くなるので、
    // 始めた場所へ返して再試行させる。
    return redirectToPath(unavailableLoginPath(returnUrl), 302);
  }
}

export { relayOwnedSignIn as POST } from "@/adapters/server/auth/owned-sign-in"; // sample:line
