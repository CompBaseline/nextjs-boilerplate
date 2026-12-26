import { useEffect, useEffectEvent } from "react";

/** Safari は、変換を確定する Enter を `isComposing` が偽のまま、この番号で送る。 */
const IME_PROCESS_KEY_CODE = 229;

/** 押されたキー。 */
export type PageKey = {
  /** キーの名前。1 文字のキーは小文字に揃える。 */
  readonly key: string;
  /** 押し続けて、繰り返し届いたものか。 */
  readonly repeated: boolean;
  /** Shift と一緒に押したか。 */
  readonly shifted: boolean;
  /** Ctrl と一緒に押したか。 */
  readonly withControl: boolean;
};

/**
 * 日本語などの変換に使われているキーか。
 *
 * @param event - キーのイベント
 * @returns 変換中なら true
 */
export function isComposing(event: {
  readonly isComposing: boolean;
  readonly keyCode: number;
}): boolean {
  return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}

/**
 * 画面のどこに居ても効くキーを受け取る。
 *
 * @remarks
 * 文字を入れる欄に居るとき、Shift 以外の修飾キーと一緒に押したとき、ダイアログが開いているとき、ほかが先に使ったときは受け取らない。
 * Ctrl+F だけは、欄に居ても受け取る。
 *
 * @param onPageKey - 押されたキーを受け取る。使ったら true を返し、ブラウザーの動きを止める
 */
export function usePageKeys(onPageKey: (pressed: PageKey) => boolean): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isComposing(event)) return;
    if (event.metaKey || event.altKey || isDialogOpen()) return;
    if (event.ctrlKey ? event.key.toLowerCase() !== "f" : isTextEntry(event.target)) return;

    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const pressed = {
      key,
      repeated: event.repeat,
      shifted: event.shiftKey,
      withControl: event.ctrlKey,
    };
    if (onPageKey(pressed)) event.preventDefault();
  });

  useEffect(() => {
    /**
     * 登録と解除で同じ関数を渡すために、名前を付けてある。
     *
     * @param event - キーのイベント
     */
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);

    return () => window.removeEventListener("keydown", listener);
  }, []);
}

/**
 * 文字や値を入れる所に居るか。
 *
 * @param target - イベントの届いた要素
 * @returns 入れる所なら true
 */
function isTextEntry(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/**
 * ダイアログが開いているか。
 *
 * @returns 開いていれば true
 */
function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}
