"use client";

import Link from "next/link";
import { useCallback, useRef } from "react";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import type { ButtonVariant } from "@/components/design-system/action/button/button.definition";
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
import { useConfirmationDialog } from "@/components/use-confirmation-dialog";
import { useSubmissionConfirmation } from "@/components/use-submission-confirmation";
import { useViewerValue, ViewerField } from "@/components/viewer-boundary";
import { ErrorKind } from "@/errors/error-kind";
import { hasOpenSubmission } from "@/model/open-submission";
import { submissionFailureTitle } from "@/model/submission-title";
import { PURCHASE_TRANSITION_FORM_NAMES } from "../../../form-names";
import type { PurchaseTransitionState } from "../../../form-state";

/** `PurchaseTransitionButton` の props。 */
export type PurchaseTransitionButtonProps = {
  /** 状態を進める対象の購入。 */
  purchaseCode: string;
  /** 送信先。結果は外側が受ける。 */
  formAction: (formData: FormData) => void;
  /** 応答待ちか。待つ間は、画面を離れるとき以外は確認を閉じさせない。 */
  pending: boolean;
  /** 操作の名前。確認を開くボタンと、確認の中の実行ボタンが同じ名前を持つ。 */
  label: string;
  /** 待っているあいだの名前。 */
  pendingLabel: string;
  /** 確認の見出し。 */
  confirmTitle: string;
  /** 確認の本文。何が起きるかと、戻せるかどうかを書く。 */
  confirmDescription: string;
  /** 直前の送信の結果。通らなかったことを、確認を開いたまま伝えるために読む。 */
  state: PurchaseTransitionState;
  /** 通らなかったときの見出し。 */
  failureTitle: string;
  /** 読み込み直す行き先。状態で拒まれたときだけ添える。 */
  reloadHref: string;
  /**
   * 確認を開く操作の見た目。
   *
   * @remarks
   * **並んだ操作の中でどれを主に見せるかを表します。** 押した先に起きることの重さではありません。
   */
  variant?: ButtonVariant;
  /**
   * 確認の中の実行操作の見た目。
   *
   * @remarks
   * **こちらが起きることの重さを表します。** 確定するのはこのボタンなので、戻せない操作はここで
   * 赤く出します。開く側を静かにしても、確定の瞬間には必ず目に入ります。省略すると開く側に揃います。
   */
  confirmVariant?: ButtonVariant;
};

/**
 * 結果が返ったときに確認を閉じるか。
 *
 * @param state - 返った結果
 * @returns 成立したなら true
 */
function isSettled(state: PurchaseTransitionState): boolean {
  return state.status === "success";
}

/** 確認の中の実行ボタン。 */
function TransitionSubmit({
  label,
  pending,
  pendingLabel,
  variant,
}: {
  label: string;
  pending: boolean;
  pendingLabel: string;
  variant: ButtonVariant;
}) {
  return (
    <Button pending={pending} pendingLabel={pendingLabel} type="submit" variant={variant}>
      {label}
    </Button>
  );
}

/**
 * 購入の状態を 1 つ進める操作。押すと確認を開く。
 *
 * @remarks
 * 確認を挟む。通らなかった結果は確認の中に出し、状態で拒まれたときだけ読み込み直す導線を添える。
 * 成立の知らせは出さない
 * （[画面要件](<../../../../../../docs/spec/route/shop/purchases/[code]/page.screen.md#how-results-are-shown>)）。
 *
 * 確認は `AlertDialogAction` ではなく form の submit で行います。`AlertDialogAction` は押した
 * 時点で dialog を閉じるため、送信中の表示が利用者の見ていない場所に出ます。
 *
 * 読み込み直す導線は文言ではなく分類で出し分けます。文言を合図にすると、文言を直した瞬間に
 * 出し分けが黙って壊れます。
 *
 * @see Storybook `Features/Purchases/Detail/TransitionButton`
 */
export function PurchaseTransitionButton({
  purchaseCode,
  formAction,
  label,
  pending,
  pendingLabel,
  confirmTitle,
  confirmDescription,
  state,
  failureTitle,
  reloadHref,
  variant = BUTTON_VARIANT.DEFAULT,
  confirmVariant = variant,
}: PurchaseTransitionButtonProps) {
  const viewer = useViewerValue();
  const openerRef = useRef<HTMLButtonElement>(null);
  const confirmation = useSubmissionConfirmation({ state, closes: isSettled });
  const { failureRef, onCloseAutoFocus, onOpenAutoFocus, onOpenChange } = useConfirmationDialog({
    onDismiss: confirmation.close,
    onOpen: confirmation.open,
    openerRef,
    pending,
  });
  const { markSent } = confirmation;
  const submit = useCallback(
    (formData: FormData) => {
      markSent();
      formAction(formData);
    },
    [formAction, markSent],
  );
  const failed =
    !confirmation.isResultDismissed && state.status === "error" && state.formError !== null;

  return (
    <AlertDialog onOpenChange={onOpenChange} open={confirmation.isOpen}>
      <AlertDialogTrigger asChild>
        <Button ref={openerRef} variant={variant}>
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={onOpenAutoFocus}>
        <form action={submit}>
          <ViewerField />
          <input
            name={PURCHASE_TRANSITION_FORM_NAMES.purchaseCode}
            type="hidden"
            value={purchaseCode}
          />
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{confirmDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          {failed ? (
            <div className="mt-4 outline-hidden" ref={failureRef} tabIndex={-1}>
              <FormFeedback
                description={state.formError}
                title={submissionFailureTitle(
                  hasOpenSubmission(state, viewer, purchaseCode),
                  failureTitle,
                )}
                variant="destructive"
              >
                {state.kind === ErrorKind.CONFLICT ? (
                  <Button asChild size="sm" variant={BUTTON_VARIANT.OUTLINE}>
                    <Link href={reloadHref}>読み込み直す</Link>
                  </Button>
                ) : null}
              </FormFeedback>
            </div>
          ) : null}
          <AlertDialogFooter className="mt-6">
            <AlertDialogCancel disabled={pending} type="button">
              やめる
            </AlertDialogCancel>
            <TransitionSubmit
              label={label}
              pending={pending}
              pendingLabel={pendingLabel}
              variant={confirmVariant}
            />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
