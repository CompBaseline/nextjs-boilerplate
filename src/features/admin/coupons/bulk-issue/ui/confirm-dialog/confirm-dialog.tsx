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
import { useSubmissionRecord } from "@/components/use-recorded-submission";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { submissionFailureTitle } from "@/model/submission-title";
import { BULK_ISSUE_CONFIRMED_VALUE, BULK_ISSUE_FORM_NAMES } from "../../form-state";
import type { BulkIssueConfirmation } from "../../issue-summary";
import { BULK_ISSUE_WORDS } from "../../submission-words";

/** `BulkIssueConfirmDialog` の props。 */
export type BulkIssueConfirmDialogProps = {
  /** 確認を表示するか。 */
  readonly open: boolean;
  /** 応答待ちか。待つ間は、画面を離れるとき以外は確認を閉じさせない。 */
  readonly pending: boolean;
  /** 送信を始めさせないか。前の発行の返事を待つ間に真にする。 */
  readonly disabled: boolean;
  /** 確認が閉じたときの操作。画面を離れて閉じたなら、引数が真になる。 */
  readonly onDismiss: (isForced?: boolean) => void;
  /** 確認済みの内容を送る操作。 */
  readonly formAction: (formData: FormData) => void;
  /** 送信する欄と読み上げる条件。 */
  readonly confirmation: BulkIssueConfirmation;
  /** 再送を同じ発行へ畳むキー。 */
  readonly idempotencyKey: string;
  /** 確認内に出す全体の拒否。 */
  readonly failures: readonly string[];
  /** いまのキーで送った発行に、結果の定まらないものが残っているか。失敗の見出しを変える。 */
  readonly outcomeOpen: boolean;
  /** 確認を開く操作。開いたときに focus があった要素へ戻せなければ、閉じたときにここへ移す。 */
  readonly openerRef: RefObject<HTMLButtonElement | null>;
};

/** 確認の中で、一括発行を送るボタン。 */
function BulkIssueSubmit({ disabled, pending }: { disabled: boolean; pending: boolean }) {
  return (
    <Button disabled={disabled} pending={pending} pendingLabel="発行しています…" type="submit">
      全員へ発行する
    </Button>
  );
}

/** 取り消せない一括発行の条件と影響を送信前に確認する。 */
export function BulkIssueConfirmDialog({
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
}: BulkIssueConfirmDialogProps) {
  const { failureRef, onCloseAutoFocus, onOpenAutoFocus, onOpenChange } = useConfirmationDialog({
    onDismiss,
    openerRef,
    pending,
  });

  const isOutdated = useSubmissionRecord().halted?.stop === "outdated";

  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus} onOpenAutoFocus={onOpenAutoFocus}>
        <form action={formAction} className="grid gap-4">
          {confirmation.fields.map(([name, value]) => (
            <input key={name} name={name} type="hidden" value={value} />
          ))}
          <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
          <input
            name={BULK_ISSUE_FORM_NAMES.confirmed}
            type="hidden"
            value={BULK_ISSUE_CONFIRMED_VALUE}
          />
          <AlertDialogHeader>
            <AlertDialogTitle>退会していない全利用者へ発行しますか？</AlertDialogTitle>
            <AlertDialogDescription>
              退会していない全員へ 1
              枚ずつ発行します。発行は取り消せません。成功後に新しく押し直すと、全員へもう 1
              枚ずつ発行されます。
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
                  {submissionFailureTitle(outcomeOpen, "一括発行できませんでした")}
                </AlertTitle>
                <AlertDescription>
                  {failures.map((failure) => (
                    <p key={failure}>{failure}</p>
                  ))}
                </AlertDescription>
              </Alert>
            </div>
          )}
          <div
            className={isOutdated ? "outline-hidden" : "contents"}
            ref={isOutdated ? failureRef : undefined}
            tabIndex={-1}
          >
            <SubmissionNotice inDialog onDismiss={onDismiss} words={BULK_ISSUE_WORDS} />
          </div>
          {isOutdated ? null : (
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending} type="button">
                やめる
              </AlertDialogCancel>
              <BulkIssueSubmit disabled={disabled} pending={pending} />
            </AlertDialogFooter>
          )}
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
