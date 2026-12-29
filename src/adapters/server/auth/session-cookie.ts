import "server-only";

import { isServedOverTls } from "@/config/auth/auth.schema";
import { getAuthConfig } from "@/config/auth/auth.server";

/**
 * cookie 名の接頭辞。
 *
 * @remarks
 * 用途を名前に含めるのは、ブラウザの一覧を見た人が何の cookie か辿れるようにするためです
 * （`docs/rules.md#data-classification`）。`auth` は BFF が認証のために置くものを指します。
 */
const PREFIX = "auth";

/** 封緘した session を載せる cookie の名前。 */
export const SESSION_COOKIE_NAME = `${PREFIX}_session`;
export const BROWSER_ATTEMPT_COOKIE_NAME = `${PREFIX}_browser`;
export const REGISTRATION_COOKIE_NAME = `${PREFIX}_registration`;

/** 認可要求の往復で一時状態を載せる cookie の名前。 */
export const TRANSACTION_COOKIE_NAME = `${PREFIX}_tx`;

/**
 * 認可要求の一時状態が生きる秒数。
 *
 * @remarks
 * IdP の画面で利用者が入力を終えるまでの猶予です。長く取ると、離脱した認可要求の一時状態が
 * ブラウザに残り続けます。
 */
export const TRANSACTION_MAX_AGE_SECONDS = 600;

/** session を破棄した後に、ブラウザから読める乱数を残す秒数。 */
export const SIGNED_OUT_TURN_MAX_AGE_SECONDS = 600;

/** ブラウザから読める乱数を、最後に替えてから少なくとも残す秒数。 */
export const LAST_TURN_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/**
 * cookie に共通で付ける属性。
 *
 * @remarks
 * 属性の既定は `docs/rules.md#data-classification` が持ちます。ここに書くのは、この口に固有の判断だけです。
 *
 * `sameSite: "lax"` は他サイトからの POST に cookie を載せない一方、IdP からのリダイレクト
 * （トップレベルの GET ナビゲーション）では送出されます。`strict` にすると callback で
 * cookie が届かず、認証が成立しません。
 *
 * `secure` は認証設定のコールバック URL が HTTPS のときに付けます。プロトコルの判定は
 * {@link isServedOverTls} が持ちます。
 *
 * @returns cookie に共通で付ける属性
 */
export function baseCookieOptions(): {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: "/";
} {
  return {
    httpOnly: true,
    secure: isServedOverTls(getAuthConfig().redirectUri),
    sameSite: "lax",
    path: "/",
  };
}

/**
 * `auth_turn` と `auth_last_turn` の cookie に付ける、ブラウザから読める属性。
 *
 * @returns cookie に付ける属性
 */
export function turnCookieOptions(): Omit<ReturnType<typeof baseCookieOptions>, "httpOnly"> & {
  httpOnly: false;
} {
  return { ...baseCookieOptions(), httpOnly: false };
}

/**
 * ブラウザが 1 つの cookie に保存できるバイト数。名前と値の合計で数える。
 *
 * @remarks
 * 超えた `Set-Cookie` は知らせずに捨てられます。書く前に {@link assertCookieFits} で確かめます。
 */
const MAX_COOKIE_BYTES = 4096;

/**
 * ブラウザが保存できない大きさの cookie を書こうとした失敗。
 *
 * @remarks
 * 文は記録にそのまま残るので、持つのは名前と大きさだけです。値は資格情報を含みます。
 */
export class CookieTooLargeError extends Error {
  constructor(name: string, bytes: number) {
    super(`${name} は ${bytes} バイトで、上限の ${MAX_COOKIE_BYTES} バイトを超えています`);
    this.name = "CookieTooLargeError";
  }
}

/**
 * cookie がブラウザに保存できる大きさであることを確かめる。
 *
 * @param name - cookie の名前
 * @param value - 符号化する前の値。大きさは、書き出すときと同じ符号化をしてから数える
 * @throws {CookieTooLargeError} 上限を超えるとき
 */
export function assertCookieFits(name: string, value: string): void {
  const bytes = name.length + encodeURIComponent(value).length;
  if (bytes > MAX_COOKIE_BYTES) throw new CookieTooLargeError(name, bytes);
}
