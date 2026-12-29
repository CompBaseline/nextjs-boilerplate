"use client";

import { type RefObject, useActionState, useCallback } from "react";
import { APP_SHELL_MAIN_ID } from "@/components/shell/app-shell/app-shell.definition";
import {
  type ConfirmationDialog,
  useConfirmationDialog,
} from "@/components/use-confirmation-dialog";
import { useSubmissionConfirmation } from "@/components/use-submission-confirmation";
import { useViewerValue } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";

import { type CartActionState, clearCartAction } from "./actions";
import { CART_TARGET } from "./cart-target";
import { focusCart } from "./focus-target";

/** カートを空にする確認と送信。 */
export type CartClearing = {
  /** 確認を開く。 */
  readonly open: () => void;
  /** 確認を開いているか。 */
  readonly isOpen: boolean;
  /** dialog に繋ぐ値。 */
  readonly dialog: ConfirmationDialog;
  /** 応答待ちか。 */
  readonly pending: boolean;
  /** 直前の送信の結果。利用者が下げた後は、まだ送っていない姿になる。 */
  readonly state: CartActionState;
  /** 結果の分からない、カートを空にする送信が残っているか。 */
  readonly isOutcomeOpen: boolean;
  /** 送る。 */
  readonly submit: (formData: FormData) => void;
};

/**
 * 結果が返ったときに確認を閉じるか。
 *
 * @param state - 返った結果
 * @returns 成立したなら true
 */
function isSettled(state: CartActionState): boolean {
  return state.status === "success";
}

/**
 * カートを空にする送信と、その確認の開閉を持つ。
 *
 * @remarks
 * 確認を閉じたときに、開いた操作がもう無ければ、focus の行き先は {@link focusCart} が選びます。
 *
 * @param openerRef - 確認を開く操作。開いたときに focus があった要素へ戻せなければ、ここへ移す
 * @returns 確認と送信
 */
export function useCartClearing(openerRef: RefObject<HTMLElement | null>): CartClearing {
  const viewer = useViewerValue();
  const [state, dispatch, pending] = useActionState<CartActionState, FormData>(
    clearCartAction,
    idleActionState(),
  );
  const { close, isOpen, isResultDismissed, markSent, open } = useSubmissionConfirmation({
    state,
    closes: isSettled,
  });
  const dialog = useConfirmationDialog({ onDismiss: close, openerRef, pending });
  const { onCloseAutoFocus } = dialog;
  const returnFocus = useCallback(
    (event: Event) => {
      onCloseAutoFocus(event);
      if (event.defaultPrevented && openerRef.current === null) focusCart(APP_SHELL_MAIN_ID);
    },
    [onCloseAutoFocus, openerRef],
  );
  const submit = useCallback(
    (formData: FormData) => {
      markSent();
      dispatch(formData);
    },
    [dispatch, markSent],
  );

  return {
    open,
    isOpen,
    dialog: { ...dialog, onCloseAutoFocus: returnFocus },
    pending,
    state: isResultDismissed ? idleActionState() : state,
    isOutcomeOpen: hasOpenSubmission(state, viewer, CART_TARGET),
    submit,
  };
}
