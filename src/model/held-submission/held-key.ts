/** 預けた送信の保存キーの、先頭の区切り。 */
export const HELD_KEY_PREFIX = "held-submission";

/** 控えを 1 件に決める組。 */
export type HeldUnit = {
  /** 人の照合値。 */
  readonly person: string;
  readonly operation: string;
  /** 対象の照合値。対象の無い操作では null。 */
  readonly target: string | null;
};

/**
 * 控えを置く保存キーを作る。
 *
 * @param unit - 控えを 1 件に決める組
 * @returns 保存キー
 */
export function toHeldKey({ person, operation, target }: HeldUnit): string {
  return [HELD_KEY_PREFIX, person, operation, ...(target === null ? [] : [target])].join(":");
}

/**
 * 保存キーが、預けた送信のものかを見分ける。
 *
 * @remarks
 * 見るのは用途だけです。人や操作を読めるかは `readHeld` が答えます。
 *
 * @param key - 保存キー
 * @returns 預けた送信のものなら true
 */
export function isHeldKey(key: string): boolean {
  return key.startsWith(`${HELD_KEY_PREFIX}:`);
}
