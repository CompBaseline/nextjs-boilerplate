"use client";

import { useCallback } from "react";
import { useFormStatus } from "react-dom";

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
import { submissionFailureTitle } from "@/model/submission-title";
import type { CampaignConfirmation } from "../../campaign-summary";

/** `CampaignConfirmDialog` の props。 */
export type CampaignConfirmDialogProps = {
  /** 確認を開いているか。 */
  open: boolean;
  /** 確認をやめたことを伝える。 */
  onDismiss: () => void;
  /** 定義の送信先。 */
  formAction: () => Promise<void>;
  /** 人に見せる復唱。 */
  confirmation: CampaignConfirmation;
  /** 直前の送信が確認の中で失敗したときの文言。無ければ空。 */
  failures: readonly string[];
  /** いまの鍵で送った定義に、結果の定まらないものが残っているか。失敗の見出しを変える。 */
  outcomeOpen: boolean;
};

/**
 * 送信中は押せなくする操作。
 *
 * @remarks
 * `useFormStatus` は親の `form` の送信状態しか読めないため、`form` の子として切り出します。
 */
function CampaignSubmit() {
  const { pending } = useFormStatus();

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
 * 外側が決めます。値と、確認を通った合図は、外側が送るときに載せます。
 *
 * @see Storybook `Features/Admin/Campaigns/New/ConfirmDialog`
 */
export function CampaignConfirmDialog({
  confirmation,
  failures,
  formAction,
  onDismiss,
  open,
  outcomeOpen,
}: CampaignConfirmDialogProps) {
  /**
   * 確認をやめたことを呼び出し元へ伝える。
   *
   * @remarks
   * 開くのは画面の操作が選ばれたときだけで、この面は trigger を持たない。したがって開閉の合図が
   * 来るのは閉じるときに限られる。
   */
  const close = useCallback(() => onDismiss(), [onDismiss]);

  return (
    <AlertDialog onOpenChange={close} open={open}>
      <AlertDialogContent>
        <form action={formAction} className="grid gap-4">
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
            <Alert variant="destructive">
              <AlertTitle>{submissionFailureTitle(outcomeOpen, "定義できませんでした")}</AlertTitle>
              <AlertDescription>
                {failures.map((failure) => (
                  <p key={failure}>{failure}</p>
                ))}
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel type="button">やめる</AlertDialogCancel>
            <CampaignSubmit />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
