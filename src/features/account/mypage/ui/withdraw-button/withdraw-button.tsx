"use client";

import { useActionState, useCallback, useRef } from "react";
import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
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
import { useRefusedResultRecheck } from "@/components/personal-content";
import { useConfirmationDialog } from "@/components/use-confirmation-dialog";
import { useSubmissionConfirmation } from "@/components/use-submission-confirmation";
import { useViewerValue, ViewerField } from "@/components/viewer-boundary";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { submissionFailureTitle } from "@/model/submission-title";
import { withdrawAction } from "../../../actions";
import { WITHDRAW_TARGET, type WithdrawFormState } from "../../../form-state";

const CONFIRM_LABEL = "退会する";
const PENDING_LABEL = "退会しています…";

/**
 * 確認 dialog の中の実行ボタン。
 *
 * @remarks
 * 送信中は押せなくします。二重送信の防止と、押した操作が進んでいることの表示を兼ねます。
 */
function WithdrawSubmit({ pending }: { pending: boolean }) {
  const label = pending ? PENDING_LABEL : CONFIRM_LABEL;

  return (
    <Button aria-disabled={pending} type="submit" variant={BUTTON_VARIANT.DESTRUCTIVE}>
      {label}
    </Button>
  );
}

/**
 * 結果が返ったときに確認を閉じるか。
 *
 * @param state - 返った結果
 * @returns 成立したなら true
 */
function isSettled(state: WithdrawFormState): boolean {
  return state.status === "success";
}

/**
 * 退会。押すと確認 dialog を開く。
 *
 * @remarks
 * 確認は `AlertDialogAction` ではなく form の submit で行い、失敗の文言も dialog の内側に置きます
 * （`docs/spec/route/shop/mypage/page.screen.md#account-closure`）。開いているあいだ外側は
 * `aria-hidden` で支援技術から届かないためです。
 */
export function WithdrawButton() {
  const viewer = useViewerValue();
  const [state, dispatch, isPending] = useActionState<WithdrawFormState, FormData>(
    withdrawAction,
    idleActionState(),
  );
  const openerRef = useRef<HTMLButtonElement>(null);
  const confirmation = useSubmissionConfirmation({ state, closes: isSettled });
  const { failureRef, onCloseAutoFocus, onOpenAutoFocus, onOpenChange } = useConfirmationDialog({
    onDismiss: confirmation.close,
    onOpen: confirmation.open,
    openerRef,
    pending: isPending,
  });
  useRefusedResultRecheck(state);
  const { markSent } = confirmation;
  const submit = useCallback(
    (formData: FormData) => {
      markSent();
      dispatch(formData);
    },
    [dispatch, markSent],
  );
  const failure =
    !confirmation.isResultDismissed && state.status === "error" ? state.formError : null;

  return (
    <AlertDialog onOpenChange={onOpenChange} open={confirmation.isOpen}>
      <AlertDialogTrigger asChild>
        <Button className="w-full" ref={openerRef} variant={BUTTON_VARIANT.DESTRUCTIVE}>
          {CONFIRM_LABEL}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={onOpenAutoFocus}>
        <form action={submit}>
          <ViewerField />
          <AlertDialogHeader>
            <AlertDialogTitle>退会してもよろしいですか？</AlertDialogTitle>
            <AlertDialogDescription>
              退会するとアカウントと登録情報は利用できなくなり、元に戻すことはできません。進行中の購入が残っている場合は退会できません。退会が成立しても、関連データの処理には時間がかかることがあります。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {failure === null ? null : (
            <div className="mt-4 outline-hidden" ref={failureRef} tabIndex={-1}>
              <FormFeedback
                description={failure}
                title={submissionFailureTitle(
                  hasOpenSubmission(state, viewer, WITHDRAW_TARGET),
                  "退会できませんでした",
                )}
                variant="destructive"
              />
            </div>
          )}
          <AlertDialogFooter className="mt-6">
            <AlertDialogCancel disabled={isPending} type="button">
              キャンセル
            </AlertDialogCancel>
            <WithdrawSubmit pending={isPending} />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
