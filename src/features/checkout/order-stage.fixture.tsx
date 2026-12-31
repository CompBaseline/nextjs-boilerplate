import type { ReactNode } from "react";
import { fn } from "storybook/test";

import { openedWith, recordedActions } from "@/components/recorded-submission.fixture";
import { succeededActionState } from "@/model/action-state";
import type { OpenedRecord } from "@/model/submission-record";

import { OrderRecord } from "./confirm/ui/order-record/order-record";
import { PlaceOrderSubmission } from "./confirm/ui/place-order-submission/place-order-submission";
import {
  PLACE_ORDER_CONFLICT,
  type PlaceOrderActions,
  type PlaceOrderFormState,
  type RefetchedFailure,
} from "./form-state";

/**
 * カタログとテストでの、確定の結果。
 *
 * @remarks
 * 本物は成立した時点で完了画面へ送るため、成功の状態は画面に現れません。ここには送り先が無いので、
 * 成功を返して押した後の画面に留まります。
 */
export const placeOrderAnswer = fn(
  (_formData: FormData): Promise<PlaceOrderFormState> =>
    Promise.resolve(succeededActionState("PURCHASE-CODE")),
).mockName("placeOrderAnswer");

/**
 * 画面の内容を取り直させた失敗を作る。
 *
 * @param failure - 失敗の中身
 * @returns 確定の結果
 */
export function refetchedFailure(
  failure: Omit<RefetchedFailure, "status" | "refetched">,
): PlaceOrderFormState {
  return { ...failure, status: "error", refetched: true };
}

/** {@link placeOrderAnswer} の結果を返す Server Action の組。 */
export const PLACE_ORDER_ACTIONS: PlaceOrderActions = recordedActions(
  (formData) => placeOrderAnswer(formData),
  { conflict: PLACE_ORDER_CONFLICT },
);

/** {@link OrderStage} の props。 */
export type OrderStageProps = {
  /** 確定を送る Server Action の組。省くと {@link PLACE_ORDER_ACTIONS}。 */
  actions?: PlaceOrderActions;
  /** 画面を開いたときの記録。省くと、何も記録していない。 */
  opened?: OpenedRecord | null;
  children: ReactNode;
};

/** 購入の記録と確定の送信を、route と同じ順で外側に置く。 */
export function OrderStage({
  actions = PLACE_ORDER_ACTIONS,
  opened = openedWith(),
  children,
}: OrderStageProps) {
  return (
    <OrderRecord actions={actions} opened={opened} operation="order">
      <PlaceOrderSubmission actions={actions}>{children}</PlaceOrderSubmission>
    </OrderRecord>
  );
}
