"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "../../../form-fields";
import { usePlaceOrderState } from "../place-order-state/place-order-state";
import { PlaceOrderError, PlaceOrderSubmit } from "../place-order-submit/place-order-submit";

/** {@link PlaceOrderForm} の props。 */
export type PlaceOrderFormProps = {
  /** 確定できる明細があるか。無ければ押せない。 */
  orderable: boolean;
};

const LABEL = "注文を確定する";

/**
 * 購入をそのまま確定する操作。
 *
 * @remarks
 * 鍵も送信の状態も `../place-order-state` が 1 つだけ持ちます。
 *
 * 金額が変わっている場合はこの姿を使いません。確かめてから送る
 * [`PriceChangeConfirm`](../price-change-confirm/price-change-confirm.tsx) が受け持ち、
 * どちらを出すかは呼び出し元が選びます。
 *
 * 確かめを開いたままこの姿に替わると、focus を持っていた確かめが、開いたボタンごと外れます。ほかに
 * focus が無ければ form が受けます。ボタンには移しません。確かめで押そうとした Enter が、確定に
 * なるためです。
 */
export function PlaceOrderForm({ orderable }: PlaceOrderFormProps) {
  const { formAction, idempotencyKey, keyRef, couponId, shownLines, priceCheckOpen } =
    usePlaceOrderState();
  const [replacesCheck] = useState(priceCheckOpen);
  const form = useRef<HTMLFormElement>(null);
  const { runWhenShown } = usePersonalFocus();

  useLayoutEffect(() => {
    if (!replacesCheck) return;

    runWhenShown(() => {
      if (isUnfocused(document.activeElement)) form.current?.focus();
    });
  }, [replacesCheck, runWhenShown]);

  return (
    <form
      action={formAction}
      aria-label={replacesCheck ? LABEL : undefined}
      className="flex flex-col gap-2 outline-hidden"
      ref={form}
      tabIndex={replacesCheck ? -1 : undefined}
    >
      <input name={IDEMPOTENCY_KEY_FIELD} ref={keyRef} type="hidden" value={idempotencyKey} />
      <input name={SHOWN_LINES_FIELD} type="hidden" value={shownLines} />
      {couponId === null ? null : <input name={COUPON_ID_FIELD} type="hidden" value={couponId} />}
      <PlaceOrderSubmit fullWidth label={LABEL} orderable={orderable} />
      <PlaceOrderError />
    </form>
  );
}
