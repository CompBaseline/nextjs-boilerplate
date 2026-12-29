"use client";

import { type ChangeEvent, type KeyboardEvent, useCallback, useOptimistic, useState } from "react";
import { INQUIRY_BODY_MAX_LENGTH } from "@/adapters/client/api/inquiry-limits";
import { Button } from "@/components/design-system/action/button/button";
import { Label } from "@/components/design-system/form/label/label";
import { Textarea } from "@/components/design-system/form/textarea/textarea";
import type { HeldFill } from "@/components/held-desk";
import { useEmptyGuard } from "@/components/use-empty-guard";
import { heldTextOf } from "@/model/held-submission/held-form";
import { INQUIRY_BODY_FIELD } from "../../../form-names";
import { EMPTY_BODY_MESSAGE, type InquiryMessageActionState } from "../../../form-state";

/** `InquiryComposer` の props。 */
export type InquiryComposerProps = {
  /** 送信の受け口。送信が終わるまで解決しない。 */
  action: (formData: FormData) => Promise<void>;
  /** 直前の送信の結果。 */
  state: InquiryMessageActionState;
  /** 送る前に分かった、本文の誤り。無ければ null。 */
  bodyError: string | null;
  /** 欄に入れる中身。別の値になったら入れる。 */
  fill: HeldFill | null;
  /** 送信中か。 */
  pending: boolean;
  /** 送信を受けられないか。送信中も含む。true のあいだ本文を書き換えさせない。 */
  isBlocked: boolean;
  /** 直前の送信の結果が定まっていないか。true のあいだ本文を書き換えさせない。 */
  outcomeOpen: boolean;
};

const LABEL = "お問い合わせ内容";

const PLACEHOLDER = "ご用件をご記入ください";

const SUBMIT_LABEL = "送信";

const SENDING_LABEL = "送信中";

/** 変換を確定する打鍵に Safari が付ける keyCode。`isComposing` が立たないため、これで見分ける。 */
const IME_PROCESS_KEY_CODE = 229;

const LOCKED_ID = `${INQUIRY_BODY_FIELD}-locked`;

const LOCKED_MESSAGE =
  "前回の送信の結果が分かるまで、本文は書き換えられません。同じ本文でもう一度送信してください。";

/**
 * 送信欄。書きかけはここが持ち、成立したときだけ片付ける。
 *
 * @remarks
 * **送信中と、結果が定まらないあいだは本文を書き換えさせません。** 受け取る側は同じ鍵の再送に初回の
 * 結果を返すため、書き換えた本文には書き換える前の本文の結果が黙って返ります
 * （`model/idempotency-key.ts`）。値を送信に載せ続けるよう、`disabled` ではなく `readOnly` で止めます。
 * 理由は、結果が定まらないあいだだけ欄に結びます。
 */
export function InquiryComposer({
  action,
  state,
  bodyError,
  fill,
  pending,
  isBlocked,
  outcomeOpen,
}: InquiryComposerProps) {
  const [draft, setDraft] = useState("");
  const [seenFill, setSeenFill] = useState(fill);
  const [sent, setSent] = useOptimistic<{ text: string; fill: HeldFill | null } | null>(null);
  const shown = sent !== null && sent.fill === fill ? sent.text : draft;

  if (seenFill !== fill) {
    setSeenFill(fill);
    if (fill !== null) setDraft(heldTextOf(fill.content ?? [], INQUIRY_BODY_FIELD));
  }

  const send = useCallback(
    async (formData: FormData) => {
      const value = formData.get(INQUIRY_BODY_FIELD);

      /* istanbul ignore next -- 入力欄を持つ form が送るため、欠けることも File になることも無い。TS の絞り込みのためだけの分岐。 */
      const text = typeof value === "string" ? value : "";
      setSent({ text, fill });
      setDraft(text);
      await action(formData);
    },
    [action, fill, setSent],
  );
  const {
    error: emptyError,
    clear: clearEmpty,
    refuseEmpty,
  } = useEmptyGuard(draft, EMPTY_BODY_MESSAGE);
  const serverBodyErrors =
    state.status === "error" ? (state.fieldErrors?.[INQUIRY_BODY_FIELD] ?? []) : [];
  const refusal = emptyError ?? bodyError;
  const bodyErrors = refusal === null ? serverBodyErrors : [refusal];
  const submitLabel = pending ? SENDING_LABEL : SUBMIT_LABEL;
  const describedBy = [
    outcomeOpen ? LOCKED_ID : null,
    bodyErrors.length === 0 ? null : `${INQUIRY_BODY_FIELD}-error`,
  ]
    .filter((id) => id !== null)
    .join(" ");

  const keepDraft = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setDraft(event.target.value);
      clearEmpty();
    },
    [clearEmpty],
  );

  const submitOnModifierEnter = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (isBlocked || event.nativeEvent.isComposing || event.keyCode === IME_PROCESS_KEY_CODE) {
        return;
      }

      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();

        if (!event.repeat) {
          event.currentTarget.form?.requestSubmit();
        }
      }
    },
    [isBlocked],
  );

  return (
    <form action={send} className="flex flex-col gap-2" onSubmit={refuseEmpty}>
      <Label className="sr-only" htmlFor={INQUIRY_BODY_FIELD}>
        {LABEL}
      </Label>
      <Textarea
        aria-describedby={describedBy === "" ? undefined : describedBy}
        aria-invalid={bodyErrors.length === 0 ? undefined : true}
        aria-required
        id={INQUIRY_BODY_FIELD}
        maxLength={INQUIRY_BODY_MAX_LENGTH}
        name={INQUIRY_BODY_FIELD}
        onChange={keepDraft}
        onKeyDown={submitOnModifierEnter}
        placeholder={PLACEHOLDER}
        readOnly={isBlocked || outcomeOpen}
        rows={3}
        value={shown}
      />

      {outcomeOpen ? (
        <p className="text-muted-foreground text-sm" id={LOCKED_ID}>
          {LOCKED_MESSAGE}
        </p>
      ) : null}

      {bodyErrors.length === 0 ? null : (
        <p className="text-sm text-destructive" id={`${INQUIRY_BODY_FIELD}-error`}>
          {bodyErrors.join(" ")}
        </p>
      )}

      <div className="flex justify-end">
        <Button aria-disabled={isBlocked} type="submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
