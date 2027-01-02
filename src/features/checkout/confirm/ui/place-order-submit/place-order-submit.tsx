"use client";

import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { submissionFailureTitle } from "@/model/submission-title";

import { NOTHING_TO_ORDER_MESSAGE } from "../../../form-state";
import { OrderChanges } from "../order-changes/order-changes";
import { usePlaceOrderState } from "../place-order-state/place-order-state";
import { usePlaceOrderSubmission } from "../place-order-submission/place-order-submission";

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
const CHANGED_TITLE = "注文の内容が変わりました";
const OPEN_OUTCOME_CHANGED_MESSAGE =
  "前回の注文が成立したかは、まだ分かりません。注文の内容が変わったため、今回の注文は送っていません。購入履歴で前回の注文を確かめてから、もう一度確定してください。";
const OPEN_OUTCOME_CHECK_MESSAGE =
  "前回の注文が成立したかは、まだ分かりません。注文の内容が変わったため、今回の注文は送っていません。購入履歴で前回の注文を確かめてください。";
const OPEN_OUTCOME_NOTHING_MESSAGE =
  "前回の注文が成立したかは、まだ分かりません。いま購入できる商品がないため、もう一度確定することはできません。購入履歴で前回の注文を確かめてください。";
const COUPON_DROPPED_TITLE = "選んでいたクーポンは外れました。";
const COUPON_DROPPED_MESSAGE = "このまま確定すると、クーポンを使わない注文になります。";
const UNREADABLE_CHANGED_MESSAGE =
  "注文はまだ確定していません。最新の内容を読み込めませんでした。「再試行」を押して、内容を確かめてください。";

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
 *
 * 前の注文の結果を確かめているあいだも押せなくします。
 */
export function PlaceOrderSubmit({ label, orderable, fullWidth = false }: PlaceOrderSubmitProps) {
  const { isChecking, isPending } = usePlaceOrderState();

  return (
    <Button
      className={fullWidth ? "w-full" : undefined}
      disabled={!orderable || isChecking}
      pending={isPending}
      pendingLabel={PENDING_LABEL}
      type="submit"
    >
      {label}
    </Button>
  );
}

/** {@link PlaceOrderError} の props。 */
export type PlaceOrderErrorProps = {
  /** 金額の確かめを開くボタン。 */
  opener?: RefObject<HTMLButtonElement | null>;
};

/**
 * 確定が通らなかったことの見出しと文言を出す。
 *
 * @remarks
 * 画面の内容を確かめ直してもらうときは、focus をここへ移します。利用者が別の操作へ移っていれば、移しません。
 * 確定の form とそのボタンは、別の操作に数えません。
 * 金額の確かめを開くボタンは、別の操作に数えません。待つ間に確かめを閉じると、focus はそこへ自動で
 * 戻ります。
 */
function PlaceOrderNotice({
  description,
  opener,
  children,
}: PlaceOrderErrorProps & {
  description: string | null;
  children?: ReactNode;
}) {
  const { contentChanged, formError, outcomeOpen, recheck } = usePlaceOrderSubmission();
  const feedback = useRef<HTMLDivElement>(null);
  const { runWhenShown } = usePersonalFocus();

  useLayoutEffect(() => {
    if (recheck === null) return;

    runWhenShown(() => {
      const active = document.activeElement;
      const form = active instanceof HTMLButtonElement ? active.form : active;
      const isConfirming =
        form instanceof HTMLFormElement &&
        form.elements.namedItem(IDEMPOTENCY_KEY_FIELD) instanceof HTMLInputElement;

      if (isConfirming || active === opener?.current || isUnfocused(active)) {
        feedback.current?.focus();
      }
    });
  }, [recheck, opener, runWhenShown]);

  if (formError === null) {
    return null;
  }

  const refused = contentChanged === null ? FAILURE_TITLE : CHANGED_TITLE;

  return (
    <div className="outline-hidden" ref={feedback} tabIndex={-1}>
      <FormFeedback
        description={description ?? formError}
        title={submissionFailureTitle(outcomeOpen, refused)}
        variant="destructive"
      >
        {children}
      </FormFeedback>
    </div>
  );
}

/** 選んでいたクーポンが外れ、確定するとクーポンを使わない注文になることを出す。確定できなければ出さない。 */
function CouponDroppedNotice() {
  const { couponDropped, orderable } = usePlaceOrderState();

  return couponDropped && orderable ? (
    <FormFeedback
      description={COUPON_DROPPED_MESSAGE}
      title={COUPON_DROPPED_TITLE}
      variant="warning"
    />
  ) : null;
}

/**
 * 確定が通らなかったことと、選んでいたクーポンが外れたことを、確定の操作の隣に出す。
 *
 * @remarks
 * 成立したときは何も出しません。見せた内容との違いは、送ったときの明細といまの明細から求めるので、
 * 取り直しでさらに変わっても、並ぶのはいまの内容との違いです。
 *
 * 確定できる明細が無ければ、どの失敗でも、もう一度の確定を求めない文言に替えます。
 */
export function PlaceOrderError({ opener }: PlaceOrderErrorProps) {
  const { contentChanged, outcomeOpen, recheck } = usePlaceOrderSubmission();
  const { lineChanges, orderable } = usePlaceOrderState();
  const [stop, setStop] = useState({ by: recheck, count: 0 });

  if (stop.by !== recheck) {
    setStop({ by: recheck, count: stop.count + 1 });
  }

  const checkOnly =
    contentChanged === null ? OPEN_OUTCOME_NOTHING_MESSAGE : OPEN_OUTCOME_CHECK_MESSAGE;
  const nothing = outcomeOpen ? checkOnly : NOTHING_TO_ORDER_MESSAGE;
  const changed = contentChanged !== null && outcomeOpen ? OPEN_OUTCOME_CHANGED_MESSAGE : null;

  return (
    <>
      <PlaceOrderNotice description={orderable ? changed : nothing} opener={opener}>
        {lineChanges.length === 0 ? null : <OrderChanges changes={lineChanges} key={stop.count} />}
      </PlaceOrderNotice>
      <CouponDroppedNotice />
    </>
  );
}

/**
 * 確定が通らなかったことを、画面の中身を読めなかったときに出す。
 *
 * @remarks
 * いまの明細が無いため、違いの一覧は出しません。
 */
export function PlaceOrderUnreadable() {
  const { contentChanged, outcomeOpen } = usePlaceOrderSubmission();
  const unread = outcomeOpen ? OPEN_OUTCOME_CHECK_MESSAGE : UNREADABLE_CHANGED_MESSAGE;

  return <PlaceOrderNotice description={contentChanged === null ? null : unread} />;
}
