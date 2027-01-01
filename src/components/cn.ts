import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const mergeClassNames = extendTailwindMerge({
  // 既定は、後ろに `text-*` があると前の `leading-*` を消す。Tailwind v4 の文字の大きさは先に置いた
  // 行の高さを保つので、CSS の側に合わせて残す。
  override: { conflictingClassGroups: { "font-size": [] } },
  extend: {
    theme: {
      "font-weight": ["emphasis"],
      shadow: [
        "panel",
        "glow-inner",
        "glow-primary",
        "glow-outer",
        "glow-edge",
        "glow-info",
        "glow-success",
        "glow-warning",
        "glow-destructive",
      ],
      "text-shadow": ["glow", "glow-strong"],
      blur: ["panel"],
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
