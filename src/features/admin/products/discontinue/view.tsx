"use client";

import Link from "next/link";
import { type ReactNode, useActionState, useCallback, useRef, useState } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import { useRefusedResultRecheck } from "@/components/personal-content";
import { useSubmissionConfirmation } from "@/components/use-submission-confirmation";
import { useSubmissionKey } from "@/components/use-submission-key";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import type { ConflictMeaning } from "@/model/idempotency-key";
import type { ProductDiscontinueImpact, ProductId } from "@/model/product/product";
import { submissionFailureTitle } from "@/model/submission-title";

import { resendResultOf } from "../../confirmation-feedback";
import { ADMIN_PRODUCT_LIST_PATH, adminProductDiscontinuePath } from "../../paths";
import {
  checkConditions,
  closesConfirmation,
  failuresOf,
  fieldMessagesOf,
} from "./discontinue-feedback";
import {
  DISCONTINUE_RESEND_CONFLICT_MESSAGE,
  type DiscontinueProductAction,
  type DiscontinueProductField,
  type DiscontinueProductState,
} from "./form-state";
import {
  DiscontinueConditionsFields,
  type DiscontinueConditionValues,
} from "./ui/conditions-fields/conditions-fields";
import { DiscontinueConfirmDialog } from "./ui/confirm-dialog/confirm-dialog";
import { DiscontinuedState } from "./ui/discontinued-state/discontinued-state";
import { DiscontinueImpactSummary } from "./ui/impact-summary/impact-summary";
import { DiscontinueResult } from "./ui/result/result";

/**
 * 商品が廃番に対してどこに立っているか。
 *
 * @remarks
 * 廃番の商品には見積もりを取りません。見積もりが無いことと廃番であることは同じ 1 つの事実です。
 * 理由は機能要件（`docs/spec/route/admin/products/[id]/discontinue/page.function.md#fetching`）。
 */
export type DiscontinueStanding =
  | { readonly kind: "discontinued"; readonly discontinuedAt: Date }
  | { readonly kind: "open"; readonly impact: ProductDiscontinueImpact };

/** `AdminProductDiscontinueView` の props。 */
export type AdminProductDiscontinueViewProps = {
  /** 廃番にする商品。 */
  product: { readonly id: ProductId; readonly name: string };
  /** 読み込んだ時点の立ち位置。 */
  standing: DiscontinueStanding;
  /** 進行中の購入が残っているときに並べる区画。取得は外側が持つ。 */
  remainingPurchases: ReactNode;
  /** 廃番の送信先。 */
  discontinueAction: DiscontinueProductAction;
};

const DISCONTINUE_CONFLICT: ConflictMeaning = "in-progress-on-resend";

const LOCKED_MESSAGE =
  "前回の廃番の結果が分かるまで、条件は書き換えられません。同じ条件でもう一度廃番にしてください。";

/** まだ何も打っていない条件。既定値を置かない。 */
const EMPTY_VALUES: DiscontinueConditionValues = {
  couponDiscountRate: "",
  couponValidityDays: "",
};

/**
 * 商品を廃番にする画面の、唯一の client island。
 *
 * @remarks
 * **送信の状態・冪等キー・打っている条件をここだけが持ちます。** 成立したときも拒まれたときも、
 * 送信先がこの画面を取り直させます。取り直しは props だけを差し替えるため、ここが unmount されず、
 * 結果と打った条件が残ります。3 つの立ち位置（実行できる / 進行中の購入が残っている / 既に廃番）の
 * 出し分けをこの内側で行うのはそのためで、外側で姿ごとに別の木を返すと、取り直しのたびに結果が
 * 消えます。
 *
 * 鍵は mount のときに作り、応答が送信を確定させたら作り直します。結果が定まらないあいだは
 * 条件を書き換えさせず、同じ条件で送り直させます（理由は `model/idempotency-key.ts`）。
 *
 * 画面が何を約束するかは
 * [機能要件](../../../../../docs/spec/route/admin/products/[id]/discontinue/page.function.md)と[画面要件](../../../../../docs/spec/route/admin/products/[id]/discontinue/page.screen.md)。
 *
 * @see Storybook `Page/Admin/Products/Discontinue`
 */
export function AdminProductDiscontinueView({
  discontinueAction,
  product,
  remainingPurchases,
  standing,
}: AdminProductDiscontinueViewProps) {
  const [state, dispatch, isPending] = useActionState<DiscontinueProductState, FormData>(
    discontinueAction,
    idleActionState(),
  );
  const { conflictOpen, idempotencyKey, outcomeOpen } = useSubmissionKey(state, {
    conflict: DISCONTINUE_CONFLICT,
  });
  const result = conflictOpen ? resendResultOf(state, DISCONTINUE_RESEND_CONFLICT_MESSAGE) : state;
  const [values, setValues] = useState(EMPTY_VALUES);
  const [checked, setChecked] = useState<Partial<Record<DiscontinueProductField, string>>>({});
  const openerRef = useRef<HTMLButtonElement>(null);
  const dialog = useSubmissionConfirmation({ state, result, closes: closesConfirmation });
  const { dismissResult: dismiss, isOpen, markSent, open } = dialog;
  useRefusedResultRecheck(state);

  const changeValues = useCallback(
    (next: DiscontinueConditionValues) => {
      setValues(next);
      setChecked({});
      dismiss();
    },
    [dismiss],
  );

  const openConfirmation = useCallback(() => {
    const errors = checkConditions(values);

    setChecked(errors);

    if (Object.keys(errors).length === 0) open();
  }, [open, values]);

  const submit = useCallback(
    (formData: FormData) => {
      markSent();
      dispatch(formData);
    },
    [dispatch, markSent],
  );

  const shown = dialog.isResultDismissed ? null : result;
  const conflicted = shown?.status === "error" && shown.kind === ErrorKind.CONFLICT;
  const canExecute = standing.kind === "open" && standing.impact.inProgressPurchaseCount === 0;
  const failures = shown === null ? [] : failuresOf(shown);
  const [screenFailures, dialogFailures] =
    conflicted || !canExecute ? [failures, []] : [[], failures];
  const reloadHref = adminProductDiscontinuePath(product.id);
  const lockedReason = outcomeOpen ? LOCKED_MESSAGE : undefined;

  return (
    <div className="grid gap-6">
      {state.status === "success" ? <DiscontinueResult result={state.value} /> : null}

      {standing.kind === "discontinued" ? (
        <>
          <DiscontinuedState discontinuedAt={standing.discontinuedAt} />
          <div>
            <Button asChild variant="outline">
              <Link href={ADMIN_PRODUCT_LIST_PATH}>商品一覧へ戻る</Link>
            </Button>
          </div>
        </>
      ) : (
        <>
          <DiscontinueImpactSummary impact={standing.impact} reloadHref={reloadHref} />

          <DiscontinueFailure failures={screenFailures} outcomeOpen={outcomeOpen} />

          {canExecute ? (
            <>
              <DiscontinueConditionsFields
                locked={outcomeOpen || isPending}
                lockedReason={lockedReason}
                messages={fieldMessagesOf(checked, shown)}
                onValuesChange={changeValues}
                values={values}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  onClick={openConfirmation}
                  ref={openerRef}
                  type="button"
                  variant="destructive"
                >
                  廃番にする
                </Button>
                <Button asChild variant="ghost">
                  <Link href={ADMIN_PRODUCT_LIST_PATH}>キャンセル</Link>
                </Button>
              </div>
              <DiscontinueConfirmDialog
                estimatedUserCount={standing.impact.affectedUserCount}
                failures={dialogFailures}
                formAction={submit}
                idempotencyKey={idempotencyKey}
                onDismiss={dialog.close}
                open={isOpen}
                openerRef={openerRef}
                outcomeOpen={outcomeOpen}
                pending={isPending}
                product={product}
                values={values}
              />
            </>
          ) : (
            remainingPurchases
          )}
        </>
      )}
    </div>
  );
}

/**
 * 確認の外に出す、廃番の失敗。無ければ何も出さない。
 *
 * @param props - 失敗の文言と、結果の定まらない送信が残っているか
 */
function DiscontinueFailure({
  failures,
  outcomeOpen,
}: {
  failures: readonly string[];
  outcomeOpen: boolean;
}) {
  if (failures.length === 0) return null;

  return (
    <FormFeedback
      description={failures.map((failure) => (
        <span className="block" key={failure}>
          {failure}
        </span>
      ))}
      title={submissionFailureTitle(outcomeOpen, "廃番にできませんでした")}
      variant="destructive"
    />
  );
}
