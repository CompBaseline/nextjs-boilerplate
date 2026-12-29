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
import { useConfirmationDialog } from "@/components/use-confirmation-dialog";
import { ViewerField } from "@/components/viewer-boundary";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { submissionFailureTitle } from "@/model/submission-title";
import type { CampaignConfirmation } from "../../campaign-summary";
import { CAMPAIGN_CONFIRMED_VALUE, CAMPAIGN_FORM_NAMES } from "../../form-names";

/** `CampaignConfirmDialog` の props。 */
export type CampaignConfirmDialogProps = {
  /** 確認を開いているか。 */
  open: boolean;
  /** 応答待ちか。待つ間は、画面を離れるとき以外は確認を閉じさせない。 */
  pending: boolean;
  /** 確認を開く操作。開いたときに focus があった要素へ戻せなければ、閉じたときにここへ移す。 */
  openerRef: RefObject<HTMLButtonElement | null>;
  /** 確認が閉じたことを伝える。画面を離れて閉じたなら、引数が真になる。 */
  onDismiss: (isForced?: boolean) => void;
  /** 定義の送信先。 */
  formAction: (formData: FormData) => void;
  /** 送る値と、人に見せる復唱。 */
  confirmation: CampaignConfirmation;
  /** 再送を初回の結果へ畳むための鍵。 */
  idempotencyKey: string;
  /** 直前の送信が確認の中で失敗したときの文言。無ければ空。 */
  failures: readonly string[];
  /** いまの鍵で送った定義に、結果の定まらないものが残っているか。失敗の見出しを変える。 */
  outcomeOpen: boolean;
};

/** 確認の中で、定義を送るボタン。 */
function CampaignSubmit({ pending }: { pending: boolean }) {
  return (
    <Button pending={pending} pendingLabel="定義しています…" type="submit">
      定義する
    </Button>
  );
}

/**
 * キャンペーンを定義する前の確認。
 *
 * @remarks
 * **定義した後は直せないため、確認を挟みます。**
 *
 * 送信は dialog の中の form が担い、押した瞬間には閉じません。結果は外側が受け、閉じるかどうかも
 * 外側が決めます。値は外側の欄が持つものを、送るときに載せ直します。
 *
 * 確認を通った合図を載せるのはこの form だけです。送信先は合図の無い送信を受けません。
 *
 * @see Storybook `Features/Admin/Campaigns/New/ConfirmDialog`
 */
export function CampaignConfirmDialog({
  confirmation,
  failures,
  formAction,
  idempotencyKey,
  onDismiss,
  open,
  openerRef,
  outcomeOpen,
  pending,
}: CampaignConfirmDialogProps) {
  const dialog = useConfirmationDialog({ onDismiss, openerRef, pending });

  return (
    <AlertDialog onOpenChange={dialog.onOpenChange} open={open}>
      <AlertDialogContent
        onCloseAutoFocus={dialog.onCloseAutoFocus}
        onOpenAutoFocus={dialog.onOpenAutoFocus}
      >
        <form action={formAction} className="grid gap-4">
          <ViewerField />
          {confirmation.fields.map(([name, value]) => (
            <input key={name} name={name} type="hidden" value={value} />
          ))}
          <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
          <input
            name={CAMPAIGN_FORM_NAMES.confirmed}
            type="hidden"
            value={CAMPAIGN_CONFIRMED_VALUE}
          />
          <AlertDialogHeader>
            <AlertDialogTitle>この内容でキャンペーンを定義しますか？</AlertDialogTitle>
            <AlertDialogDescription>
              定義した後は内容を変えられず、同じコードはもう使えません。配布を止めることはできます。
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
            <div className="outline-hidden" ref={dialog.failureRef} tabIndex={-1}>
              <Alert variant="destructive">
                <AlertTitle>
                  {submissionFailureTitle(outcomeOpen, "定義できませんでした")}
                </AlertTitle>
                <AlertDescription>
                  {failures.map((failure) => (
                    <p key={failure}>{failure}</p>
                  ))}
                </AlertDescription>
              </Alert>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending} type="button">
              やめる
            </AlertDialogCancel>
            <CampaignSubmit pending={pending} />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
