"use client";

import { createContext, useActionState, useContext } from "react";

import { useRefusedResultRecheck } from "@/components/personal-content";
import { useViewerValue } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";

import type { CartActionState } from "./actions";
import { removeCartItemAction, setCartItemQuantityAction } from "./actions";
import { CART_PATH } from "./facade/paths/paths";

/** 明細 1 行に対する操作。 */
export type CartRowOperation = {
  readonly action: (previous: CartActionState, formData: FormData) => Promise<CartActionState>;
  /** 画面がつながる前の送信の結果を受け取る場所。操作ごとに分ける。 */
  readonly resultPath: string;
  /** 失敗したときの見出し。 */
  readonly failureTitle: string;
};

/** 明細 1 行に対する操作の一覧。 */
export const CART_ROW_OPERATION = {
  setQuantity: {
    action: setCartItemQuantityAction,
    resultPath: `${CART_PATH}#quantity`,
    failureTitle: "数量を変更できませんでした",
  },
  matchStock: {
    action: setCartItemQuantityAction,
    resultPath: `${CART_PATH}#match-stock`,
    failureTitle: "数量を合わせられませんでした",
  },
  remove: {
    action: removeCartItemAction,
    resultPath: `${CART_PATH}#remove`,
    failureTitle: "削除できませんでした",
  },
} as const satisfies Record<string, CartRowOperation>;

/** 行の操作の結果を、操作ごとの場所で受け取る画面か。 */
export const CartRowResultsContext = createContext(false);

/**
 * 明細 1 行に対する操作と、その行への結果を持つ。
 *
 * @remarks
 * `CartRowResults` の内側では、画面がつながる前の送信の結果が、同じ操作を持つどの行にも届きます。ほかの行と
 * 分かる結果は返しません。
 *
 * @param operation - 操作
 * @param productId - 行の商品
 * @returns この行への結果と、フォームに渡す送信、この行の操作に結果の分からない送信が残っているか
 */
export function useCartRowOperation(
  operation: CartRowOperation,
  productId: string,
): readonly [CartActionState, (formData: FormData) => void, boolean] {
  const viewer = useViewerValue();
  const shared = useContext(CartRowResultsContext);
  const [state, formAction] = useActionState<CartActionState, FormData>(
    operation.action,
    idleActionState(),
    shared ? operation.resultPath : undefined,
  );
  useRefusedResultRecheck(state);

  return [
    state.productId === undefined || state.productId === productId ? state : idleActionState(),
    formAction,
    hasOpenSubmission(state, viewer, productId),
  ];
}
