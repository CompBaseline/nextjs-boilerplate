"use client";

import { useEffect, useRef } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";

import { OrderChanges } from "../order-changes/order-changes";
import { usePlaceOrderState } from "../place-order-state/place-order-state";

/** {@link PlaceOrderSubmit} の props。 */
export type PlaceOrderSubmitProps = {
  /** 見えている文言。 */
  label: string;
  /** 確定できる明細があるか。無ければ押せない。 */
  orderable: boolean;
  /**
   * 器の幅いっぱいに広げるか。集計の中では主操作として広げ、確かめの footer では文言の幅に収める。
   *
   * @defaultValue false
   */
  fullWidth?: boolean;
};

const PENDING_LABEL = "注文を確定しています";
const FAILURE_TITLE = "注文を確定できませんでした";
const OPEN_OUTCOME_TITLE = "結果を確認できませんでした";
const CHANGED_TITLE = "注文の内容が変わりました";
const OPEN_OUTCOME_CHANGED_MESSAGE =
  "前回の注文が成立したかは、まだ分かりません。注文の内容が変わったため、今回の注文は送っていません。購入履歴で前回の注文を確かめてから、もう一度確定してください。";

/**
 * 購入を確定する送信部。
 *
 * @remarks
 * 待っているかは `../place-order-state` から採ります（`useFormStatus` を使わない理由もそこにあります）。
 *
 * 送信中の見せ方と、そのあいだ押せなくすることは `Button` が持ちます。ここが渡すのは、待って
 * いることを支援技術へ伝える文言だけです。
 *
 * この画面では鍵が同じなので二度押しても購入は増えませんが、**それを理由に押せるまま残しません**
 * （押せなくする理由は `Button` の `pending`）。
 */
export function PlaceOrderSubmit({ label, orderable, fullWidth = false }: PlaceOrderSubmitProps) {
  const { isPending } = usePlaceOrderState();

  return (
    <Button
      className={fullWidth ? "w-full" : undefined}
      disabled={!orderable}
      pending={isPending}
      pendingLabel={PENDING_LABEL}
      type="submit"
    >
      {label}
    </Button>
  );
}

/**
 * 確定が通らなかったことを、その操作の隣に出す。
 *
 * @remarks
 * 成立したときは何も出しません。見せた内容との違いで止まり、押した操作が画面から消えて focus が
 * 行き場を失っていれば、ここへ移します。
 */
export function PlaceOrderError() {
  const { formError, outcomeOpen, lineChanges, shownNames } = usePlaceOrderState();
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lineChanges !== null && document.activeElement === document.body) {
      feedback.current?.focus();
    }
  }, [lineChanges]);

  if (formError === null) {
    return null;
  }

  if (lineChanges !== null) {
    return (
      <div ref={feedback} tabIndex={-1}>
        <FormFeedback
          description={outcomeOpen ? OPEN_OUTCOME_CHANGED_MESSAGE : formError}
          title={outcomeOpen ? OPEN_OUTCOME_TITLE : CHANGED_TITLE}
          variant="destructive"
        >
          <OrderChanges changes={lineChanges} shownNames={shownNames} />
        </FormFeedback>
      </div>
    );
  }

  return (
    <FormFeedback
      description={formError}
      title={outcomeOpen ? OPEN_OUTCOME_TITLE : FAILURE_TITLE}
      variant="destructive"
    />
  );
}
