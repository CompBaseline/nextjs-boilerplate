"use client";

import { useRef } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";

import { useCartClearing } from "../../use-cart-clearing";
import { CartClearDialog } from "../clear-dialog/clear-dialog";

/**
 * カートの画面で、明細をすべて取り除く操作。押すと確認を開く。
 *
 * @see Storybook `Features/Cart/ClearButton`
 */
export function CartClearButton() {
  const openerRef = useRef<HTMLButtonElement>(null);
  const clearing = useCartClearing(openerRef);

  return (
    <div className="flex flex-col gap-2">
      <Button
        aria-haspopup="dialog"
        className="w-full"
        onClick={clearing.open}
        ref={openerRef}
        size={BUTTON_SIZE.SMALL}
        type="button"
        variant={BUTTON_VARIANT.GHOST}
      >
        カートを空にする
      </Button>
      <CartClearDialog clearing={clearing} />
    </div>
  );
}
