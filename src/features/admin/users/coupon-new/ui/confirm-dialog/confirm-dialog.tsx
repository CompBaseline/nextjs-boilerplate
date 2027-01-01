"use client";

import type { RefObject } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { SubmissionNotice } from "@/components/patterns/submission-notice/submission-notice";
import { useConfirmationDialog } from "@/components/use-confirmation-dialog";
import { ViewerField } from "@/components/viewer-boundary";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { submissionFailureTitle } from "@/model/submission-title";

import { ISSUE_CONFIRMED_VALUE, ISSUE_FORM_NAMES } from "../../form-names";
import type { IssueConfirmation } from "../../issue-summary";
import type { IssueRecipient } from "../../recipient";
import { ISSUE_WORDS } from "../../submission-words";

/** `IssueConfirmDialog` の props。 */
export type IssueConfirmDialogProps = {
  /** 確認を開いているか。 */
  open: boolean;
  /** 応答待ちか。待つ間は、画面を離れるとき以外は確認を閉じさせない。 */
  pending: boolean;
  /** 確認を開く操作。開いたときに focus があった要素へ戻せなければ、閉じたときにここへ移す。 */
  openerRef: RefObject<HTMLButtonElement | null>;
  /** 送信を始めさせないか。前の発行の返事を待つ間に真にする。 */
  disabled: boolean;
  /** 確認が閉じたことを伝える。画面を離れて閉じたなら、引数が真になる。 */
  onDismiss: (isForced?: boolean) => void;
  /** 発行を送る。受給者・内容・冪等キー・確認の合図を載せた値を受ける。 */
  formAction: (formData: FormData) => void;
  /** 受給者。名前を見出しに出し、識別子を hidden で載せる。 */
  recipient: Pick<IssueRecipient, "id" | "name">;
  /** 送る値と、人に見せる復唱。 */
  confirmation: IssueConfirmation;
  /** この送信の冪等キー。持ち主は呼び出し元で、ここでは載せるだけ。 */
  idempotencyKey: string;
  /** 確認の中に出す失敗の文言。 */
  failures: readonly string[];
  /** 直前の送信の結果が定まっていないか。 */
  outcomeOpen: boolean;
};

/** 確認の中で、発行を送るボタン。 */
function IssueSubmit({ disabled, pending }: { disabled: boolean; pending: boolean }) {
  return (
    <Button disabled={disabled} pending={pending} pendingLabel="発行しています…" type="submit">
      発行する
    </Button>
  );
}

/**
 * 発行の確認。受給者を名指しし、発行が取り消せないことを述べてから送る。
 *
 * @remarks
 * 発行の form に確認済みの値を載せます。受け取る側はこの値が欠けている送信を拒みます。
 *
 * @param props - {@link IssueConfirmDialogProps} を参照。
 * @see Storybook `Features/Admin/Users/CouponNew/ConfirmDialog`
 */
export function IssueConfirmDialog({
  confirmation,
  disabled,
  failures,
  formAction,
  idempotencyKey,
  onDismiss,
  open,
  openerRef,
  outcomeOpen,
  pending,
  recipient,
}: IssueConfirmDialogProps) {
  const { failureRef, onCloseAutoFocus, onOpenAutoFocus, onOpenChange } = useConfirmationDialog({
    onDismiss,
    openerRef,
    pending,
  });

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={onOpenAutoFocus}>
        <form action={formAction} className="grid gap-4">
          <ViewerField />
          <input name={ISSUE_FORM_NAMES.userId} type="hidden" value={recipient.id} />
          {confirmation.fields.map(([name, value]) => (
            <input key={name} name={name} type="hidden" value={value} />
          ))}
          <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
          <input name={ISSUE_FORM_NAMES.confirmed} type="hidden" value={ISSUE_CONFIRMED_VALUE} />
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">
              {recipient.name} さんにこのクーポンを発行しますか？
            </AlertDialogTitle>
            <AlertDialogDescription>
              発行は取り消せません。発行したクーポンは無効にできず、内容も変えられません。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
            {confirmation.summary.map(({ detail, term }) => (
              <div className="contents" key={term}>
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="break-words">{detail}</dd>
              </div>
            ))}
          </dl>
          {failures.length === 0 ? null : (
            <div className="outline-hidden" ref={failureRef} tabIndex={-1}>
              <Alert variant="destructive">
                <AlertTitle>
                  {submissionFailureTitle(outcomeOpen, "発行できませんでした")}
                </AlertTitle>
                <AlertDescription>
                  {failures.map((failure) => (
                    <p key={failure}>{failure}</p>
                  ))}
                </AlertDescription>
              </Alert>
            </div>
          )}
          <SubmissionNotice inDialog onDismiss={onDismiss} words={ISSUE_WORDS} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending} type="button">
              やめる
            </AlertDialogCancel>
            <IssueSubmit disabled={disabled} pending={pending} />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
