"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/design-system/action/button/button";
import { useRecordedSubmission, useSubmissionRecord } from "@/components/use-recorded-submission";
import { idleActionState } from "@/model/action-state";
import type { CouponBulkIssueResult } from "@/model/coupon/coupon-bulk-issue";
import {
  closesConfirmation,
  failuresOf,
  fieldMessagesOf,
  resendResultOf,
} from "../../confirmation-feedback";
import type { CouponDiscountField, CouponDiscountValues } from "../../coupon-discount";
import type { CouponScopeValues } from "../../coupon-scope";
import { ADMIN_CAMPAIGN_LIST_PATH } from "../../paths";
import { CouponDiscountFields } from "../../ui/coupon-discount-fields/coupon-discount-fields";
import { CouponScopeFields } from "../../ui/coupon-scope-fields/coupon-scope-fields";
import type { AdminSelectOption } from "../../ui/select-field/select-field";
import { AdminTextField } from "../../ui/text-field/text-field";
import { useUnsavedChanges } from "../../ui/unsaved-changes-guard/unsaved-changes-guard";
import { useActionResultFreshness } from "../../use-action-result-freshness";
import { useProductCandidates } from "../../use-product-candidates";
import {
  BULK_ISSUE_CONFLICT,
  BULK_ISSUE_EXPIRES_AT_LABEL,
  BULK_ISSUE_FORM_NAMES,
  BULK_ISSUE_RESEND_CONFLICT_MESSAGE,
  type BulkIssueActions,
  type BulkIssueState,
} from "./form-state";
import { type BulkIssueConfirmation, bulkIssueConfirmationOf } from "./issue-summary";
import { BulkIssueConfirmDialog } from "./ui/confirm-dialog/confirm-dialog";
import { BulkIssuedResult } from "./ui/issued-result/issued-result";
import { useBulkIssueValues } from "./use-bulk-issue-values";

const LOCKED_MESSAGE =
  "前回の発行結果が分かるまで、内容は変えられません。同じ内容でもう一度発行してください。";

const INITIAL_STATE: BulkIssueState = idleActionState();

export type BulkIssueViewProps = {
  /** 対象のカテゴリとして選べる候補。 */
  readonly categoryOptions: readonly AdminSelectOption[];
  /** 確認から発行を送る Server Action の組。 */
  readonly actions: BulkIssueActions;
};

/** 一括発行の入力、確認、再送と結果を持つ Client Island。 */
export function BulkIssueView({ actions, categoryOptions }: BulkIssueViewProps) {
  const idPrefix = useId();
  const { completion, conflictOpen, dispatch, idempotencyKey, isPending, outcomeOpen, state } =
    useRecordedSubmission({ actions, initial: INITIAL_STATE, conflict: BULK_ISSUE_CONFLICT });
  const { releasedRefs, withdraw } = useSubmissionRecord();
  const [seenRelease, setSeenRelease] = useState(releasedRefs);
  const result = conflictOpen ? resendResultOf(state, BULK_ISSUE_RESEND_CONFLICT_MESSAGE) : state;
  const [confirming, setConfirming] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [productKeyword, setProductKeyword] = useState("");
  const [sentSummary, setSentSummary] = useState<BulkIssueConfirmation["summary"]>([]);
  const [issued, setIssued] = useState<{
    result: CouponBulkIssueResult;
    summary: BulkIssueConfirmation["summary"];
  } | null>(null);
  const values = useBulkIssueValues();
  const productCandidates = useProductCandidates(productKeyword);
  const { dismiss, dismissed, resultIsNew } = useActionResultFreshness(state);

  const isFailureReadRef = useRef(false);

  useUnsavedChanges(values.dirty);

  // 画面の移動と同じ描画で届いた失敗は、確認が閉じてからここへ来る。閉じる側は、
  // 確認の中にまだ出ていないと分かる。
  useEffect(() => {
    if (confirming && state.status === "error") isFailureReadRef.current = true;
  }, [confirming, state]);

  if (resultIsNew && state.status === "success") {
    setConfirming(false);
    setIssued({ result: state.value, summary: sentSummary });
    values.reset();
  } else if (resultIsNew && state.status === "error") {
    setConfirming(!closesConfirmation(result));
  }

  if (seenRelease !== releasedRefs) {
    setSeenRelease(releasedRefs);
    setConfirming(false);
    dismiss();
  }

  const { own, setDiscount, setOwn, setScope, touch, touchAll } = values;
  const changeDiscount = useCallback(
    (next: CouponDiscountValues) => {
      setDiscount(next);
      dismiss();
    },
    [dismiss, setDiscount],
  );
  const changeScope = useCallback(
    (next: CouponScopeValues) => {
      setScope(next);
      dismiss();
    },
    [dismiss, setScope],
  );
  const changeExpiresAt = useCallback(
    (value: string) => {
      setOwn("expiresAt", value);
      dismiss();
    },
    [dismiss, setOwn],
  );
  const leaveDiscount = useCallback((field: CouponDiscountField) => touch(field), [touch]);
  const leaveExpiresAt = useCallback(() => touch("expiresAt"), [touch]);
  const openConfirmation = useCallback(() => {
    if (touchAll()) {
      if (closesConfirmation(result)) dismiss();
      setConfirming(true);
    }
  }, [dismiss, result, touchAll]);
  /**
   * 確認を閉じ、失敗を下げる。画面を離れて閉じたときに、確認の中にまだ出ていない失敗だけは、次に開いた確認に
   * 出すために残す。
   *
   * @param isForced - 画面を離れて閉じたか
   */
  const closeConfirmation = useCallback(
    (isForced = false) => {
      setConfirming(false);
      withdraw();
      if (!isForced || isFailureReadRef.current) dismiss();
    },
    [dismiss, withdraw],
  );
  const issueAnother = useCallback(() => setIssued(null), []);
  const categoryName =
    categoryOptions.find((option) => option.value === values.scope.categoryId)?.label ?? "";
  const confirmation = useMemo(
    () => bulkIssueConfirmationOf(own, values.discount, values.scope, categoryName),
    [categoryName, own, values.discount, values.scope],
  );
  const submit = useCallback(
    (formData: FormData) => {
      isFailureReadRef.current = false;
      setSentSummary(confirmation.summary);
      dispatch(formData);
    },
    [confirmation.summary, dispatch],
  );

  if (issued !== null) {
    return (
      <BulkIssuedResult
        completion={completion}
        onIssueAnother={issueAnother}
        result={issued.result}
        summary={issued.summary}
      />
    );
  }

  const shown = dismissed ? null : result;
  const messages = fieldMessagesOf(values.errors, shown);

  return (
    <div className="grid gap-8">
      <p className="text-muted-foreground text-sm">
        退会していない全利用者へ、同じ条件のクーポンを 1 枚ずつ発行します。受給者は指定できません。
      </p>
      {outcomeOpen ? <p className="text-muted-foreground text-sm">{LOCKED_MESSAGE}</p> : null}
      <fieldset className="grid gap-8" disabled={outcomeOpen || isPending}>
        <CouponDiscountFields
          messages={messages}
          onLeave={leaveDiscount}
          onValuesChange={changeDiscount}
          values={values.discount}
        />
        <CouponScopeFields
          categoryOptions={categoryOptions}
          messages={messages}
          onProductSearchChange={setProductKeyword}
          onValuesChange={changeScope}
          productCandidates={productCandidates}
          values={values.scope}
        />
        <fieldset className="grid gap-4">
          <legend className="mb-2 font-emphasis text-base">有効期限</legend>
          <p className="text-muted-foreground text-sm">日時はこの端末の時間帯で入力します。</p>
          <div className="sm:max-w-md">
            <AdminTextField
              controlId={`${idPrefix}expiresAt`}
              description="この日時からは使えなくなります。"
              label={BULK_ISSUE_EXPIRES_AT_LABEL}
              name={BULK_ISSUE_FORM_NAMES.expiresAt}
              onLeave={leaveExpiresAt}
              onValueChange={changeExpiresAt}
              required={true}
              type="datetime-local"
              value={own.expiresAt}
              {...(messages.expiresAt === undefined ? {} : { message: messages.expiresAt })}
            />
          </div>
        </fieldset>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={openConfirmation} ref={openerRef} type="button">
          内容を確認する
        </Button>
        <Button asChild variant="ghost">
          <Link href={ADMIN_CAMPAIGN_LIST_PATH}>キャンセル</Link>
        </Button>
      </div>
      <BulkIssueConfirmDialog
        confirmation={confirmation}
        failures={shown === null ? [] : failuresOf(shown, closesConfirmation)}
        formAction={submit}
        idempotencyKey={idempotencyKey}
        onDismiss={closeConfirmation}
        open={confirming}
        openerRef={openerRef}
        outcomeOpen={outcomeOpen}
        pending={isPending}
      />
    </div>
  );
}
