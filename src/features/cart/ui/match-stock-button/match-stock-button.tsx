"use client";

import { useFormStatus } from "react-dom";

import { Button } from "@/components/design-system/action/button/button";
import { ViewerField } from "@/components/viewer-boundary";
import { CART_ROW_OPERATION, useCartRowOperation } from "../../row-operation";
import { CartActionError } from "../action-error/action-error";

/** `CartMatchStockButton` の props。 */
export type CartMatchStockButtonProps = {
  /** 対象の商品。 */
  productId: string;
  /** いま買える数。この数量へ合わせる。`null` か `0` なら操作を出さない。 */
  availableQuantity: number | null;
  /** 対象の名前。操作の読み上げを行ごとに区別するために使う。 */
  label: string;
};

/**
 * 送信部。`useFormStatus` は form の子でしか状態を読めないため切り出している。
 */
function MatchSubmit({ availableQuantity, label }: { availableQuantity: number; label: string }) {
  const { pending } = useFormStatus();

  return (
    <Button
      aria-label={`${label} を在庫の ${availableQuantity} 個に合わせる`}
      aria-disabled={pending}
      name="quantity"
      size="sm"
      type="submit"
      value={availableQuantity}
      variant="outline"
    >
      {`在庫の ${availableQuantity} 個に合わせる`}
    </Button>
  );
}

/**
 * 数量を、いま買える数まで下げる操作。
 *
 * @remarks
 * 合わせる数が無くなった行では操作を出さず、失敗した理由だけを出します。
 *
 * 送る数量はボタン自身が持ちます（設定の契約）。出す条件と理由は
 * [spec](../../../../../docs/spec/route/shop/cart/page.screen.md#how-conditions-are-shown)。
 *
 * @see Storybook `Features/Cart/MatchStockButton`
 */
export function CartMatchStockButton({
  productId,
  availableQuantity,
  label,
}: CartMatchStockButtonProps) {
  const [state, formAction, isOutcomeOpen] = useCartRowOperation(
    CART_ROW_OPERATION.matchStock,
    productId,
  );
  const canMatch = availableQuantity !== null && availableQuantity > 0;

  if (!canMatch && state.status !== "error") {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      {canMatch ? (
        <form action={formAction}>
          <ViewerField />
          <input name="productId" type="hidden" value={productId} />
          <MatchSubmit availableQuantity={availableQuantity} label={label} />
        </form>
      ) : null}
      <CartActionError
        isOutcomeOpen={isOutcomeOpen}
        state={state}
        title={CART_ROW_OPERATION.matchStock.failureTitle}
      />
    </div>
  );
}
