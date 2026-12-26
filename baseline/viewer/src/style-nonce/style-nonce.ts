/**
 * ダイアログが差し込む style に、応答の nonce を付けさせる。
 *
 * @remarks
 * ダイアログの部品は、背面を動かなくする style を実行中に差し込む。その部品が nonce を読む決まった名前へ渡す。
 *
 * @param page - 今のウィンドウ
 */
export function adoptStyleNonce(page: Window): void {
  const holder = page.document.querySelector<HTMLMetaElement>("meta[property=csp-nonce]");

  Object.assign(page, { __webpack_nonce__: holder?.nonce });
}
