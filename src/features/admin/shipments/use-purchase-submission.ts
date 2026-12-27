"use client";

import { useCallback, useLayoutEffect, useOptimistic, useRef } from "react";

import { SHIPMENT_FORM_NAMES } from "./form-names";

const NONE: readonly FormDataEntryValue[] = [];

/**
 * 送信中の注文を除いて送り、同じ注文を応答が返るまで 1 回だけ送る。
 *
 * @remarks
 * 行ごとの form とまとめる form が 1 つの `useActionState` を共有する画面で、返す関数をどの
 * `<form action>` にも渡します。別の注文への押下は捨てず、まとめて送る中に送信中の注文があれば、
 * 残りだけを送ります。1 件も残らなければ送りません。
 *
 * 送信中の注文は、すべての応答がそろったときにまとめて忘れます。先に済んだ注文の行は、残りの応答を
 * 待つ間も画面に残り、もう一度押せるためです。
 *
 * @param send - 送信を始める関数。`useActionState` が返す dispatch を渡します
 * @param pending - 送信中か。`send` と同じ `useActionState` の 3 つめの値
 * @returns `<form action>` に渡す関数と、送信中の注文の購入コード。まとめて送った注文は、どの行の
 *   form からも `useFormStatus` では読めないため、押せなくする判定に使います
 */
export function usePurchaseSubmission(
  send: (formData: FormData) => void,
  pending: boolean,
): readonly [submit: (formData: FormData) => void, sending: readonly FormDataEntryValue[]] {
  const inFlight = useRef<Set<FormDataEntryValue>>(new Set());
  const [sending, addSending] = useOptimistic(
    NONE,
    (codes: readonly FormDataEntryValue[], added: readonly FormDataEntryValue[]) => [
      ...codes,
      ...added,
    ],
  );

  useLayoutEffect(() => {
    if (!pending) {
      inFlight.current.clear();
    }
  }, [pending]);

  const submit = useCallback(
    (formData: FormData) => {
      const waiting = formData
        .getAll(SHIPMENT_FORM_NAMES.purchaseCode)
        .filter((code) => !inFlight.current.has(code));

      if (waiting.length === 0) {
        return;
      }

      formData.delete(SHIPMENT_FORM_NAMES.purchaseCode);
      for (const code of waiting) {
        inFlight.current.add(code);
        formData.append(SHIPMENT_FORM_NAMES.purchaseCode, code);
      }
      addSending(waiting);
      send(formData);
    },
    [addSending, send],
  );

  return [submit, sending];
}
