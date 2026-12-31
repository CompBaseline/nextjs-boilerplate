"use client";

import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import { useViewerValue, ViewerField } from "@/components/viewer-boundary";
import { hasOpenSubmission } from "@/model/open-submission";

import { CART_TARGET } from "../../cart-target";
import type { CartClearing } from "../../use-cart-clearing";
import { CartActionError } from "../action-error/action-error";

/** `CartClearDialog` の props。 */
export type CartClearDialogProps = {
  /** 確認の開閉と、送信の状態。 */
  clearing: CartClearing;
};

/**
 * カートを空にする確認。
 *
 * @remarks
 * 確認は `AlertDialogAction` ではなく form の submit で行います（約束は
 * [spec](../../../../../docs/spec/route/shop/cart/page.screen.md#how-operations-look)）。失敗の文言も
 * dialog の内側に置きます —— 開いているあいだ外側は overlay の背後で `aria-hidden` となり、
 * **支援技術からも届きません**。
 *
 * @see Storybook `Features/Cart/ClearDialog`
 */
export function CartClearDialog({ clearing }: CartClearDialogProps) {
  const viewer = useViewerValue();
  const { dialog, isOpen, pending, state, submit } = clearing;
  const { failureRef, onCloseAutoFocus, onOpenAutoFocus, onOpenChange } = dialog;
  const hasFailure = state.status === "error" && state.formError !== null;

  return (
    <AlertDialog onOpenChange={onOpenChange} open={isOpen}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={onOpenAutoFocus}>
        <form action={submit}>
          <ViewerField />
          <AlertDialogHeader>
            <AlertDialogTitle>カートを空にしますか？</AlertDialogTitle>
            <AlertDialogDescription>
              入っている商品をすべて取り除きます。元に戻すには、同じ商品をもう一度カートへ入れ直すことになります。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {hasFailure ? (
            <div className="mt-4 outline-hidden" ref={failureRef} tabIndex={-1}>
              <CartActionError
                isOutcomeOpen={hasOpenSubmission(state, viewer, CART_TARGET)}
                state={state}
                title="カートを空にできませんでした"
              />
            </div>
          ) : null}
          <AlertDialogFooter className="mt-6">
            <AlertDialogCancel disabled={pending} type="button">
              キャンセル
            </AlertDialogCancel>
            <Button
              pending={pending}
              pendingLabel="空にしています…"
              type="submit"
              variant={BUTTON_VARIANT.DESTRUCTIVE}
            >
              カートを空にする
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
