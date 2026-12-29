import * as z from "zod/mini";

import { heldOperationRule } from "./operations";

const KEY_PREFIX = "held-submission";
const REFERENCE_PATTERN = /^[\w-]{22}$/;
const HELD_VERSION = 1;

/** 期限を 1 回に尋ねてよい数。 */
export const MAX_SWEEP_TIMES = 50;

const timeSchema = z.int().check(z.nonnegative());
const anyVersionSchema = z.object({ v: z.int().check(z.positive()), at: timeSchema });

/** ブラウザに預ける値の形。 */
export const heldValueSchema = z.strictObject({
  v: z.literal(HELD_VERSION),
  at: timeSchema,
  round: z.int().check(z.positive()),
  seal: z.string(),
});

/** ブラウザに預ける値。`at` は封をした時刻（ミリ秒）、`round` は同じ封を何回目に送ったか。 */
export type HeldValue = z.infer<typeof heldValueSchema>;

/** 送信の内容の形。 */
export const heldContentSchema = z.array(
  z.tuple([z.string(), z.union([z.string(), z.array(z.string())])]),
);

/** 送信の内容。欄の名前と値の組。 */
export type HeldContent = readonly (readonly [name: string, value: string | readonly string[]])[];

/** 控えを 1 件に決める組。 */
export type HeldUnit = {
  /** 人の照合値。 */
  readonly person: string;
  readonly operation: string;
  /** 対象の照合値。対象の無い操作では null。 */
  readonly target: string | null;
};

/** 預けた値の読み取り。`newer` は、後の版が置いた値。 */
export type HeldReading =
  | { readonly kind: "readable"; readonly value: HeldValue }
  | { readonly kind: "newer"; readonly at: number }
  | { readonly kind: "broken" };

/**
 * まだ送っていない封を、預ける値にする。
 *
 * @param at - 封をした時刻（ミリ秒）
 * @param seal - 封
 * @returns 預ける値
 */
export function createHeldValue(at: number, seal: string): HeldValue {
  return { v: HELD_VERSION, at, round: 1, seal };
}

/**
 * 控えを置く保存キーを作る。
 *
 * @param unit - 控えを 1 件に決める組
 * @returns 保存キー
 */
export function toHeldKey({ person, operation, target }: HeldUnit): string {
  return [KEY_PREFIX, person, operation, ...(target === null ? [] : [target])].join(":");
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
  return key.startsWith(`${KEY_PREFIX}:`);
}

/**
 * 保存キーから、人、操作、対象を読めるかを答える。
 *
 * @param key - 保存キー
 * @returns 宣言した操作の、欠けも余りも無い保存キーなら true
 */
function hasReadableUnit(key: string): boolean {
  const [prefix, person = "", operation = "", ...targets] = key.split(":");
  const rule = heldOperationRule(operation);

  return (
    prefix === KEY_PREFIX &&
    rule !== null &&
    REFERENCE_PATTERN.test(person) &&
    targets.length === (rule.hasTarget ? 1 : 0) &&
    targets.every((target) => REFERENCE_PATTERN.test(target))
  );
}

/**
 * 預けた値を読む。
 *
 * @remarks
 * 後の版の値は `broken` に含めません。消してよいかを、古い画面は決められません。
 *
 * @param key - 値を置いていた保存キー
 * @param text - 預けた値
 * @returns 読み取り
 */
export function readHeld(key: string, text: string): HeldReading {
  const stored = parseJson(text);
  const outline = anyVersionSchema.safeParse(stored);
  if (outline.success && outline.data.v > HELD_VERSION) {
    return { kind: "newer", at: outline.data.at };
  }

  const value = heldValueSchema.safeParse(stored);

  return value.success && hasReadableUnit(key)
    ? { kind: "readable", value: value.data }
    : { kind: "broken" };
}

/**
 * 文字列を JSON として読む。
 *
 * @param text - 読む文字列
 * @returns 読んだ値。読めなければ null
 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
