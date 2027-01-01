import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

import { PRIMITIVE_TOKEN, SEMANTIC_TOKEN } from "@/model/generated/design-token";

const mergeClassNames = extendTailwindMerge({
  // 既定は、後ろに文字の大きさがあると前の `leading-*` を消す。Tailwind v4 の文字の大きさは先に
  // 置いた行の高さを保つので、CSS の側に合わせて残す。
  override: { conflictingClassGroups: { "font-size": [] } },
  extend: {
    theme: {
      "font-weight": [...PRIMITIVE_TOKEN["font-weight"], ...SEMANTIC_TOKEN["font-weight"]],
      shadow: SEMANTIC_TOKEN.shadow,
      "text-shadow": SEMANTIC_TOKEN["text-shadow"],
      blur: PRIMITIVE_TOKEN.blur,
    },
  },
});

/**
 * 条件付き class 名を連結し、Tailwind の競合する utility を最後の指定へ正規化する。
 *
 * @remarks
 * `components` 内で class 名を条件分岐するときの唯一の入口。`clsx` や
 * `tailwind-merge` を利用側から直接 import しない。
 *
 * @example
 * ```ts
 * cn("px-2", isCompact && "px-1") // "px-1"
 * ```
 *
 * @param inputs - 連結する class 名。偽の値は落ちるので、条件をそのまま渡せる
 * @returns 競合を解いた class 名
 */
export function cn(...inputs: ClassValue[]): string {
  return mergeClassNames(clsx(inputs));
}
