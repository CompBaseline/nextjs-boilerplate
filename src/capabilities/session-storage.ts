/** 保存の仕組みから読んだ結果。`failed` は、仕組みそのものが使えないこと。 */
export type StorageReading =
  | { readonly kind: "read"; readonly value: string | null }
  | { readonly kind: "failed" };

/**
 * このタブの保存の仕組みに、いまある保存キーを並べる。
 *
 * @returns 保存キーの並び。仕組みを使えなければ null
 */
export function listSessionKeys(): readonly string[] | null {
  return attempt(() => {
    const { sessionStorage } = globalThis;

    return Array.from({ length: sessionStorage.length }, (_, index) =>
      sessionStorage.key(index),
    ).filter((key) => key !== null);
  });
}

/**
 * このタブに預けた値を読む。
 *
 * @param key - 保存キー
 * @returns 読んだ結果。値が無いことと、読めないことを分ける
 */
export function readSessionItem(key: string): StorageReading {
  return (
    attempt(() => ({ kind: "read", value: globalThis.sessionStorage.getItem(key) }) as const) ?? {
      kind: "failed",
    }
  );
}

/**
 * このタブに値を預ける。
 *
 * @remarks
 * 機微な情報は、読めない形にしてから渡します。
 *
 * @param key - 保存キー
 * @param value - 預ける値
 * @returns 預けられたら true
 */
export function writeSessionItem(key: string, value: string): boolean {
  return (
    attempt(() => {
      globalThis.sessionStorage.setItem(key, value);

      return true;
    }) ?? false
  );
}

/**
 * 預けた値が思っている物のままなら、消す。
 *
 * @param key - 保存キー
 * @param expected - そこにあると思っている値
 * @returns 消したか、思っている物がもう無ければ true。仕組みを使えなければ false
 */
export function removeSessionItem(key: string, expected: string): boolean {
  return (
    attempt(() => {
      const { sessionStorage } = globalThis;
      if (sessionStorage.getItem(key) === expected) sessionStorage.removeItem(key);

      return true;
    }) ?? false
  );
}

/**
 * 保存の仕組みへの操作を試す。
 *
 * @remarks
 * ブラウザの設定によっては、`sessionStorage` を取り出すだけで例外になります。
 *
 * @typeParam T - 操作が返す型
 * @param operate - 試す操作
 * @returns 操作が返した値。例外になったら null
 */
function attempt<T>(operate: () => T): T | null {
  try {
    return operate();
  } catch {
    return null;
  }
}
