"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
  AlertDialogTrigger,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import { useSubmissionRecord } from "@/components/use-recorded-submission";
import { CART_PATH } from "@/features/cart/facade/paths/paths";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "../../../form-fields";
import { usePlaceOrderState } from "../place-order-state/place-order-state";
import { usePlaceOrderSubmission } from "../place-order-submission/place-order-submission";
import { PlaceOrderError, PlaceOrderSubmit } from "../place-order-submit/place-order-submit";

/** {@link PriceChangeConfirm} の props。 */
export type PriceChangeConfirmProps = {
  /** 確定できる明細があるか。無ければ押せない。 */
  orderable: boolean;
  /** カートに入れたときから金額が変わった商品の名前。 */
  changedNames: readonly string[];
};

const OPEN_LABEL = "注文を確定する";
const ACCEPT_LABEL = "はい";
const BACK_LABEL = "確認へ戻る";
const FIX_CART_LABEL = "カートを修正する";

/**
 * 金額が変わっていることを確かめてから確定する操作。
 *
 * @remarks
 * **カートへ入れたときと違う金額で請求されることを、確定してから知らせるわけにいきません。**
 * 確かめるのは画面だけです。Server Action は確かめを経たかを見ず、見せた内容がいまのカートと同じかを
 * 見ます。画面を取り直す失敗と、送信の記録で止まったときは閉じ、理由は背後の画面に出します。取り直すと
 * 金額の変わった印が消え、確かめたことの根拠が残らないためです。ほかの失敗は確かめの中に出し、閉じて
 * あれば背後の画面に出します。
 *
 * **開いている間に買う中身が変わったら、何がきっかけでも閉じます。** 確かめたのは、開いたときの中身だけです。
 *
 * 前の注文の結果を確かめているあいだは開かせません。押せない理由になる案内が、確かめの背後に隠れるためです。
 *
 * 鍵も送信の状態も `../place-order-state` が 1 つだけ持ちます。確かめは閉じると木ごと外れるため、
 * ここでは持ちません。
 *
 * 確かめは `AlertDialogAction` ではなく form の submit で行います。`AlertDialogAction` は押した
 * 時点で dialog を閉じるため、送信中の表示も失敗の文言も利用者の見ていない場所に出ます。
 *
 * **出口を 3 つ置きます。** 進む（はい）・見直す（確認へ戻る）・直す（カートを修正する）で、
 * 閉じるだけの操作が無いと、確かめから元の画面へ戻る手段がありません。
 *
 * カートへ移る導線は置き換えで移ります。被せている間の履歴 1 件は現在地の複製で、戻り先として
 * 残すと戻る操作が 1 回空回りします。
 */
export function PriceChangeConfirm({ orderable, changedNames }: PriceChangeConfirmProps) {
  const {
    formAction,
    idempotencyKey,
    couponId,
    shownLines,
    isChecking,
    priceCheckOpen,
    setPriceCheckOpen,
  } = usePlaceOrderState();
  const { recheck } = usePlaceOrderSubmission();
  const { halted } = useSubmissionRecord();
  const stop = recheck ?? halted;
  const [open, setOpen] = useState(false);
  const [stoppedBy, setStoppedBy] = useState<object | null>(stop);
  const [closedByStop, setClosedByStop] = useState(false);
  const [checkedLines, setCheckedLines] = useState(shownLines);
  const opener = useRef<HTMLButtonElement>(null);
  const latestStop = useRef(stop);
  const stopAtClose = useRef(stop);
  const changeOpen = useCallback((next: boolean) => {
    stopAtClose.current = latestStop.current;
    setOpen(next);
    setClosedByStop(false);
  }, []);
  const handFocusToChanges = useCallback(
    (event: Event) => {
      // 閉じ終えるまでに、失敗が届くか、開いたボタンごと外れると、focus はもう移した先に在る。
      const hasMoved = opener.current === null || latestStop.current !== stopAtClose.current;
      const handedOver = hasMoved && document.activeElement !== document.body;

      if (closedByStop || handedOver) event.preventDefault();
      setClosedByStop(false);
    },
    [closedByStop],
  );

  useLayoutEffect(() => {
    latestStop.current = stop;
  }, [stop]);

  useEffect(() => {
    if (!open) return;

    setPriceCheckOpen(true);

    return () => setPriceCheckOpen(false);
  }, [open, setPriceCheckOpen]);

  if (stoppedBy !== stop) {
    setStoppedBy(stop);

    if (stop !== null && open) {
      setOpen(false);
      setClosedByStop(true);
    }
  }

  if (checkedLines !== shownLines) {
    setCheckedLines(shownLines);
    setOpen(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <AlertDialog onOpenChange={changeOpen} open={open}>
        <AlertDialogTrigger asChild>
          <Button className="w-full" disabled={!orderable || isChecking} ref={opener} type="button">
            {OPEN_LABEL}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent onCloseAutoFocus={handFocusToChanges}>
          <form action={formAction} className="flex flex-col gap-4">
            <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
            <input name={SHOWN_LINES_FIELD} type="hidden" value={shownLines} />
            {couponId === null ? null : (
              <input name={COUPON_ID_FIELD} type="hidden" value={couponId} />
            )}
            <AlertDialogHeader>
              <AlertDialogTitle>金額が変わっています</AlertDialogTitle>
              <AlertDialogDescription>
                カートに入れたときから金額が変わった商品があります。このまま購入に進んでよろしいですか？
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ul className="list-disc pl-5 text-sm">
              {changedNames.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            <AlertDialogFooter>
              <AlertDialogCancel>{BACK_LABEL}</AlertDialogCancel>
              <Button asChild variant={BUTTON_VARIANT.OUTLINE}>
                <Link href={CART_PATH} replace>
                  {FIX_CART_LABEL}
                </Link>
              </Button>
              <PlaceOrderSubmit label={ACCEPT_LABEL} orderable={orderable} />
            </AlertDialogFooter>
            <PlaceOrderError />
          </form>
        </AlertDialogContent>
      </AlertDialog>
      {open || priceCheckOpen || closedByStop ? null : <PlaceOrderError opener={opener} />}
    </div>
  );
}
