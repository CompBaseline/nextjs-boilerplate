"use client";

import { useCallback, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

import { Button } from "@/components/design-system/action/button/button";
import { TrashIcon } from "@/components/icon";
import { useViewerValue, ViewerField } from "@/components/viewer-boundary";
import {
  type RemovedCartLine,
  useCartRemovalNotice,
  useDisplayedOrder,
} from "../../removal-memory";
import { CART_ROW_OPERATION, useCartRowOperation } from "../../row-operation";
import { CartActionError } from "../action-error/action-error";

/** `CartRemoveButton` の props。 */
export type CartRemoveButtonProps = {
  /** 取り除く対象の商品。 */
  productId: string;
  /** 対象の名前。操作の読み上げと、取り消しの案内に使う。 */
  label: string;
  /** 取り除く時点の数量。取り消しはこの数量で入れ直す。 */
  quantity: number;
};

/**
 * 送信中は押せなくする実行部。`useFormStatus` は form の子でしか状態を読めない。
 */
function RemoveSubmit({ label, onSubmit }: { label: string; onSubmit: () => void }) {
  const { pending } = useFormStatus();

  return (
    <Button
      aria-label={`${label} を削除する`}
      aria-disabled={pending}
      onClick={onSubmit}
      size="sm"
      type="submit"
      variant="ghost"
    >
      <TrashIcon aria-hidden="true" className="size-4" />
    </Button>
  );
}

/**
 * 明細 1 行をカートから取り除く操作。
 *
 * @remarks
 * 確認を挟まず取り消しを出します（[spec](../../../../../docs/spec/route/shop/cart/page.screen.md#how-operations-look)）。取り消しの
 * 表示と状態は器（`CartRemovalNoticeProvider`）が持ちます。
 *
 * 知らせるのは押した時点で、結果を待ちません。待つと、行が消えてからひと呼吸おいて案内が現れます。
 * このとき画面が並べていた順も一緒に渡します。**消えた行がどこに居たかを知っているのは画面だけ**で、
 * サーバの応答からは判りません。削除が断られたら、器へ取り下げを知らせます。結果が分からないときは、
 * 削除が成立しているかもしれないので、知らせません。
 *
 * @see Storybook `Features/Cart/RemoveButton`
 */
export function CartRemoveButton({ productId, label, quantity }: CartRemoveButtonProps) {
  const notice = useCartRemovalNotice();
  const displayedOrder = useDisplayedOrder();
  const viewer = useViewerValue();
  const [state, formAction, isOutcomeOpen] = useCartRowOperation(
    CART_ROW_OPERATION.remove,
    productId,
  );
  const withdraw = notice?.withdraw;
  const announced = useRef<RemovedCartLine | null>(null);
  const announce = useCallback(() => {
    const line = { productId, name: label, quantity, viewer };

    announced.current = line;
    notice?.notify(line, displayedOrder);
  }, [notice, displayedOrder, productId, label, quantity, viewer]);

  useEffect(() => {
    if (state.status === "error" && !isOutcomeOpen && announced.current !== null) {
      withdraw?.(announced.current);
    }
  }, [isOutcomeOpen, state, withdraw]);

  return (
    <div className="flex flex-col gap-1">
      <form action={formAction}>
        <ViewerField />
        <input name="productId" type="hidden" value={productId} />
        <RemoveSubmit label={label} onSubmit={announce} />
      </form>
      <CartActionError
        isOutcomeOpen={isOutcomeOpen}
        state={state}
        title={CART_ROW_OPERATION.remove.failureTitle}
      />
    </div>
  );
}
