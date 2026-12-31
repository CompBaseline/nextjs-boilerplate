import { type AppError, createAppError } from "@/errors/app-error";
import { ErrorKind, type ErrorKind as ErrorKindType } from "@/errors/error-kind";

/**
 * 応答の status に対応する分類。
 *
 * @remarks
 * 載せるのは、呼び出し側が扱いを変える分類だけです。BFF が返すのは自分で組み立てた応答なので、
 * それ以外の失敗はどれも「取得できなかった」に畳まれます。
 *
 * `414` を載せるのは、経路の中継が返すためです。予算を広く取りすぎた設定では送信前の判定を
 * すり抜け、ブラウザには中継が組み立てた応答だけが返ります。
 *
 * `412` は、画面を開いた人として応えられないことを表します。BFF がこの status を返すのは、画面を開いた人の
 * 照合だけです。
 *
 * **`401` / `403` / `404` を内部の失敗へ畳みません。** 呼び出し側が入り直しの促しや購読の
 * 打ち切りを分けるためです（[adapters の README](../../README.md#browser-originated-fetch-endpoints)）。
 */
const KIND_BY_STATUS: Readonly<Partial<Record<number, ErrorKindType>>> = {
  400: ErrorKind.INVALID_ARGUMENT,
  401: ErrorKind.UNAUTHENTICATED,
  403: ErrorKind.PERMISSION_DENIED,
  404: ErrorKind.NOT_FOUND,
  412: ErrorKind.VIEWER_CHANGED,
  414: ErrorKind.URI_TOO_LONG,
};

/**
 * 答えとして読めない応答を、分類した失敗にする。
 *
 * @remarks
 * 応答の本文は受け取りません。残りの受信をここで打ち切り、打ち切れるのを待たずに失敗を返します。
 *
 * @param response - BFF の応答
 * @returns 分類した失敗
 */
export function failureOf(response: Response): AppError {
  response.body?.cancel().catch(() => undefined);

  return createAppError(KIND_BY_STATUS[response.status] ?? ErrorKind.INTERNAL);
}
