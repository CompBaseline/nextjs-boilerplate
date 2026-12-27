import { loginPath } from "./paths";

/**
 * ログイン画面へ戻した理由を載せる URL のキー。
 *
 * @remarks
 * 組む側（この module）と読む側（[`read-login-notice.ts`](../read-login-notice.ts)）が同じ名前を
 * 共有します。**片方だけが知っている名前にすると、送った側は案内したつもりで、受け取る側は何も
 * 出しません。**
 */
export const LOGIN_NOTICE_KEY = "error";

/**
 * ログイン画面が案内する、戻された理由。
 *
 * @remarks
 * 載るのは分類だけです。IdP が返した本文も、どこで落ちたかも載せません。URL は利用者が直接
 * 編集でき、そのまま画面へ出す値になるためです。
 */
export const LOGIN_NOTICE = {
  /** IdP へ到達できず、認可要求を始められなかった。 */
  UNAVAILABLE: "unavailable",
  /** ログインの状態をブラウザが保存できず、完了できなかった。 */
  NOT_SAVED: "not-saved",
  REJECTED: "rejected",
  EXPIRED: "expired",
  WAIT: "wait",
  INVALID_INPUT: "invalid-input",
  ACCOUNT_UNAVAILABLE: "account-unavailable",
} as const;

/** ログイン画面が案内する、戻された理由。 */
export type LoginNotice = (typeof LOGIN_NOTICE)[keyof typeof LOGIN_NOTICE];

/**
 * 認証を始められなかったときに戻す行き先を組む。
 *
 * @remarks
 * {@link loginPath} の上に理由を足すだけにしてあります。戻り先を載せる箇所を 2 つに増やすと、
 * 検証を通していない方が生まれます。
 *
 * @param returnTo - 認証後に戻す先。同一 origin の相対パスでなければ `/` へ倒れる
 * @returns 理由を載せたログイン画面の URL
 */
export function unavailableLoginPath(returnTo: string): string {
  return `${loginPath(returnTo)}&${LOGIN_NOTICE_KEY}=${LOGIN_NOTICE.UNAVAILABLE}`;
}

/**
 * ログインの状態をブラウザが保存できなかったときに戻す行き先を組む。
 *
 * @remarks
 * 戻り先は受け取らず、常に `/` にします。保存できなかった状態には戻り先も含まれるので、残すと
 * 同じ失敗を繰り返すことがあります。
 *
 * @returns 理由を載せたログイン画面の URL
 */
export function notSavedLoginPath(): string {
  return `${loginPath("/")}&${LOGIN_NOTICE_KEY}=${LOGIN_NOTICE.NOT_SAVED}`;
}
