"use client";

import { type ReactNode, useActionState, useState } from "react";

import { useViewerValue } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";

import type { CartActionState } from "../../actions";
import {
  CART_ROW_OPERATION,
  type CartRowOperation,
  CartRowResultsContext,
} from "../../row-operation";
import { CartActionError } from "../action-error/action-error";

/** `CartMissingRowError` の props。 */
export type CartMissingRowErrorProps = {
  /** 行の操作の結果。 */
  state: CartActionState;
  /** 何ができなかったかを示す見出し。 */
  title: string;
  /** いまカートに入っている商品。 */
  presentProductIds: readonly string[];
};

/**
 * 操作した行がもう無いときに、失敗した理由を出す。
 *
 * @see Storybook `Features/Cart/MissingRowError`
 */
export function CartMissingRowError({ state, title, presentProductIds }: CartMissingRowErrorProps) {
  const viewer = useViewerValue();

  if (
    state.status !== "error" ||
    state.productId === undefined ||
    presentProductIds.includes(state.productId)
  ) {
    return null;
  }

  return (
    <div className="mb-4">
      <CartActionError
        isOutcomeOpen={hasOpenSubmission(state, viewer, state.productId)}
        state={state}
        title={title}
      />
    </div>
  );
}

/**
 * 画面がつながる前に送った操作の結果を受け取る。
 */
function MissingRowResult({
  operation,
  presentProductIds,
}: {
  operation: CartRowOperation;
  presentProductIds: readonly string[];
}) {
  const [state] = useActionState<CartActionState, FormData>(
    operation.action,
    idleActionState(),
    operation.resultPath,
  );
  const [presentOnArrival] = useState(presentProductIds);

  return (
    <CartMissingRowError
      presentProductIds={[...presentOnArrival, ...presentProductIds]}
      state={state}
      title={operation.failureTitle}
    />
  );
}

/** `CartRowResults` の props。 */
export type CartRowResultsProps = {
  /** いまカートに入っている商品。 */
  presentProductIds: readonly string[];
  /** カートの本文。 */
  children: ReactNode;
};

/**
 * 画面がつながる前に送った行の操作の結果を、行の有無によらず受け取る器。
 *
 * @remarks
 * 行の操作の結果を同じ場所で受けるので、1 つの画面に 1 つだけ置きます。
 */
export function CartRowResults({ presentProductIds, children }: CartRowResultsProps) {
  return (
    <CartRowResultsContext value={true}>
      {Object.values(CART_ROW_OPERATION).map((operation) => (
        <MissingRowResult
          key={operation.resultPath}
          operation={operation}
          presentProductIds={presentProductIds}
        />
      ))}
      {children}
    </CartRowResultsContext>
  );
}
