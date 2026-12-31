import type { KeyboardEvent } from "react";

/** 変換の処理に回されたキーを表す `keyCode`。 */
const IME_PROCESS_KEY_CODE = 229;

/**
 * 日本語入力などの変換に使われたキーか。
 *
 * @remarks
 * Safari は変換を確定する Enter を変換の終了より後に届け、`isComposing` を立てません。
 * そのため `keyCode` も見ます。
 *
 * @param event - 判定するキー操作
 * @returns 変換の操作なら true
 */
export function isComposingKey(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}
