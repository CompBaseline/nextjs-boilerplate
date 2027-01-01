import type { CouponScopeValues } from "../../coupon-scope";

/** 記録に残す名前の上限（バイト）。引用符を含む JSON の形で数える。 */
const NAME_LIMIT = 120;
const ELLIPSIS = "…";
const SEGMENTER = new Intl.Segmenter("ja", { granularity: "grapheme" });

/**
 * 名前が、記録の中で占める大きさを測る。
 *
 * @param name - 名前
 * @returns JSON の形にしたときのバイト数
 */
function sizeOf(name: string): number {
  return new TextEncoder().encode(JSON.stringify(name)).length;
}

/**
 * 記録に残した名前を、対象から引く鍵を作る。
 *
 * @param scope - 対象
 * @returns 対象の種類と ID を並べた鍵
 */
export function scopeNameKeyOf({ categoryId, kind, productId }: CouponScopeValues): string {
  return [kind, { "": "", all: "", category: categoryId, product: productId }[kind]].join(":");
}

/**
 * 対象の名前を、記録に残せる長さに縮める。
 *
 * @remarks
 * 文字の途中では切らず、縮めたことを末尾の「…」で示します。
 *
 * @param name - 画面に出ていた名前
 * @returns 上限に収まる名前
 */
export function clipScopeName(name: string): string {
  if (sizeOf(name) <= NAME_LIMIT) return name;

  let clipped = "";
  for (const { segment } of SEGMENTER.segment(name)) {
    if (sizeOf(`${clipped}${segment}${ELLIPSIS}`) > NAME_LIMIT) break;
    clipped += segment;
  }

  return `${clipped}${ELLIPSIS}`;
}
