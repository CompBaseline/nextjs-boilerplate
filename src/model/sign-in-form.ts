/**
 * ログインのフォームが送る項目の名前。
 *
 * @remarks
 * 受ける側は項目の数も照合します。フォームに項目を足すときは、受ける側の数も変えます。
 */
export const SIGN_IN_FIELD = {
  FORM_KEY: "formKey",
  INTENT: "intent",
  LOGIN_ID: "loginId",
  PASSWORD: "password",
  CODE: "code",
  RETURN_URL: "returnUrl",
  PREPARE: "prepare",
} as const;

/** ログインの送信が、どの段階のものかを表す値。 */
export const SIGN_IN_INTENT = {
  START: "start",
  CONTINUE: "continue",
  RESET: "reset",
} as const;
