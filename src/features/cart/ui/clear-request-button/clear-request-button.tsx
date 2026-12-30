"use client";

import { useCallback } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  BUTTON_SIZE,
  BUTTON_VARIANT,
} from "@/components/design-system/action/button/button.definition";

import { useCartClearRequest } from "../../clear-request";
import { CART_FOCUS_TARGET } from "../../focus-target";

/**
 * 脇のカートと引き出しに置く、カートを空にする操作。
 *
 * @remarks
 * 押すと、外枠に確認を開くよう求めます。確認も送信も持ちません。
 */
export function CartClearRequestButton() {
  const { setRequested } = useCartClearRequest();
  const request = useCallback(() => setRequested(true), [setRequested]);

  return (
    <Button
      aria-haspopup="dialog"
      className="w-full shrink-0"
      data-cart-focus={CART_FOCUS_TARGET.CLEAR}
      onClick={request}
      size={BUTTON_SIZE.SMALL}
      type="button"
      variant={BUTTON_VARIANT.GHOST}
    >
      カートを空にする
    </Button>
  );
}
