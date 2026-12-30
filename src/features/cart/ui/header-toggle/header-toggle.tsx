"use client";

import { useCallback } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { useCartStore } from "@/stores/cart-store";

import { CART_FOCUS_TARGET } from "../../focus-target";
import { CartCount } from "../count/count";

/** `CartHeaderToggle` の props。 */
export type CartHeaderToggleProps = {
  /** header に出す点数（明細の行数）。 */
  count: number;
  /**
   * 押すと本文へ被せて開くか。支援技術へ、dialog を開く操作だと伝える。
   *
   * @defaultValue false
   */
  opensDialog?: boolean;
};

/**
 * カートの入口のボタン。どの幅でも同じものを使う。
 *
 * @remarks
 * 中身を持ちません。押すと `stores` の開閉の要求が替わり、脇の領域か本文へ被せる drawer がそれに
 * 従います。
 *
 * `aria-expanded` を持たせるのは、この操作が別の領域の開閉を担っているためです。
 *
 * @see Storybook `Features/Cart/HeaderToggle`
 */
export function CartHeaderToggle({ count, opensDialog = false }: CartHeaderToggleProps) {
  const isOpen = useCartStore((state) => state.isOpen);
  const setOpen = useCartStore((state) => state.setOpen);
  const toggle = useCallback(() => setOpen(!isOpen), [isOpen, setOpen]);
  const actionLabel = isOpen ? "閉じる" : "開く";
  const accessibleName =
    count === 0 ? `カートを${actionLabel}` : `カート ${count} 点を${actionLabel}`;

  return (
    <Button
      aria-expanded={isOpen}
      aria-haspopup={opensDialog ? "dialog" : undefined}
      aria-label={accessibleName}
      data-cart-focus={CART_FOCUS_TARGET.ENTRANCE}
      onClick={toggle}
      size="sm"
      type="button"
      variant="ghost"
    >
      <CartCount count={count} />
    </Button>
  );
}
