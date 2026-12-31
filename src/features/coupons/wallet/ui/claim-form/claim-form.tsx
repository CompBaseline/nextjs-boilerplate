"use client";

import { type ChangeEvent, useCallback, useEffect, useOptimistic, useRef, useState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Field, FieldError, FieldLabel } from "@/components/design-system/form/field/field";
import { Input } from "@/components/design-system/form/input/input";
import { RequirementBadge } from "@/components/design-system/form/requirement-badge/requirement-badge";
import { CompletionHeading } from "@/components/patterns/submission-notice/completion-heading";
import { useToast } from "@/components/shell/toaster/toaster";
import { useEmptyGuard } from "@/components/use-empty-guard";
import { useRecordedSubmission } from "@/components/use-recorded-submission";
import { useSingleSubmission } from "@/components/use-single-submission";
import { idleActionState } from "@/model/action-state";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { submissionFailureTitle } from "@/model/submission-title";

import { CLAIM_CODE_FIELD } from "../../../form-names";
import {
  CLAIM_CONFLICT,
  type ClaimCouponActions,
  type ClaimCouponFormState,
  EMPTY_CODE_MESSAGE,
} from "../../../form-state";
import { ClaimSubmitButton } from "../submit-button/submit-button";

const LABEL = "キャンペーンコード";

const ERROR_ID = `${CLAIM_CODE_FIELD}-error`;

const LOCKED_ID = `${CLAIM_CODE_FIELD}-locked`;

const LOCKED_MESSAGE =
  "前回の受け取りの結果が分かるまで、コードは書き換えられません。同じコードでもう一度お試しください。";

const FAILED_TITLE = "受け取れませんでした";

const SUCCEEDED_TITLE = "クーポンを受け取りました";

const INITIAL_STATE: ClaimCouponFormState = idleActionState();

/** {@link ClaimForm} の props。 */
export type ClaimFormProps = {
  /** 受け取りを送る Server Action の組。 */
  actions: ClaimCouponActions;
};

/**
 * キャンペーンコードの受け取り欄。入力と冪等キーはここが持つ。
 *
 * @remarks
 * 送信中と、結果が定まらないあいだはコードを書き換えさせず、結果が定まらないあいだは同じコードで送り直す案内を欄に結ぶ（理由は
 * `model/idempotency-key.ts` の `leavesOutcomeOpen`）。値は送信に載り続けるよう、`disabled` ではなく
 * `readOnly` で止める。
 *
 * @see Storybook `Features/Coupons/Wallet/ClaimForm`
 */
export function ClaimForm({ actions }: ClaimFormProps) {
  const { completion, dispatch, idempotencyKey, isPending, keyRef, outcomeOpen, state } =
    useRecordedSubmission({ actions, initial: INITIAL_STATE, conflict: CLAIM_CONFLICT });
  const [code, setCode] = useState("");
  const [shown, setShown] = useOptimistic(code);
  const sendAsShown = useCallback(
    (formData: FormData) => {
      const sent = formData.get(CLAIM_CODE_FIELD);

      /* istanbul ignore next -- 入力欄を持つ form が送るため、欠けることも File になることも無い。TS の絞り込みのためだけの分岐。 */
      const text = typeof sent === "string" ? sent : "";
      setShown(text);
      setCode(text);
      dispatch(formData);
    },
    [dispatch, setShown],
  );
  const formAction = useSingleSubmission(sendAsShown, isPending);
  const {
    error: emptyError,
    clear: clearEmpty,
    refuseEmpty,
  } = useEmptyGuard(code, EMPTY_CODE_MESSAGE);
  const [seenState, setSeenState] = useState(state);
  const { toast } = useToast();
  const announced = useRef(completion);

  if (seenState !== state) {
    setSeenState(state);

    if (state.status === "success") {
      setCode("");
    }
  }

  useEffect(() => {
    if (completion !== null && announced.current !== completion) {
      announced.current = completion;
      toast({
        title: <CompletionHeading completion={completion}>{SUCCEEDED_TITLE}</CompletionHeading>,
      });
    }
  }, [completion, toast]);

  const keepCode = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      setCode(event.target.value);
      clearEmpty();
    },
    [clearEmpty],
  );

  const serverCodeErrors =
    state.status === "error" ? (state.fieldErrors?.[CLAIM_CODE_FIELD] ?? []) : [];
  const codeErrors = emptyError === null ? serverCodeErrors : [emptyError];
  const formError = state.status === "error" ? state.formError : null;
  const describedBy = [outcomeOpen ? LOCKED_ID : null, codeErrors.length === 0 ? null : ERROR_ID]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <form action={formAction} className="flex flex-col gap-3" onSubmit={refuseEmpty}>
      <input name={IDEMPOTENCY_KEY_FIELD} ref={keyRef} type="hidden" value={idempotencyKey} />

      <Field>
        <div className="flex items-center gap-2">
          <RequirementBadge required />
          <FieldLabel htmlFor={CLAIM_CODE_FIELD}>{LABEL}</FieldLabel>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            aria-describedby={describedBy === "" ? undefined : describedBy}
            aria-invalid={codeErrors.length === 0 ? undefined : true}
            aria-required
            autoComplete="off"
            className="sm:max-w-sm"
            id={CLAIM_CODE_FIELD}
            name={CLAIM_CODE_FIELD}
            onChange={keepCode}
            readOnly={isPending || outcomeOpen}
            value={shown}
          />
          <ClaimSubmitButton />
        </div>
        {outcomeOpen ? (
          <p className="text-muted-foreground text-sm" id={LOCKED_ID}>
            {LOCKED_MESSAGE}
          </p>
        ) : null}
        {codeErrors.length === 0 ? null : (
          <FieldError id={ERROR_ID}>{codeErrors.join(" ")}</FieldError>
        )}
      </Field>

      {formError === null ? null : (
        <FormFeedback
          description={formError}
          title={submissionFailureTitle(outcomeOpen, FAILED_TITLE)}
          variant="destructive"
        />
      )}
    </form>
  );
}
