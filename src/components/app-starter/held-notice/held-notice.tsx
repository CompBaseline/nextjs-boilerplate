"use client";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import type { HeldSubmission } from "@/components/use-held-submission";
import { submissionFailureTitle } from "@/model/submission-title";

const UNVERIFIABLE_TITLE = "前の送信を確かめられませんでした";
const UNVERIFIABLE_MESSAGE = "前の送信が届いたかどうかが分かるまで、新しい送信はできません。";

/** {@link HeldNotice} の props。 */
export type HeldNoticeProps = {
  /** 預けた送信の、いまの様子。 */
  held: Pick<
    HeldSubmission<unknown, string>,
    "state" | "outcomeOpen" | "isChecking" | "isUnverifiable" | "earlierCompletions" | "recheck"
  >;
  /** 送信が成立しなかったときの見出し。 */
  failureTitle: string;
  /**
   * ほかの面に覆われていて、まだ伝えないか。
   *
   * @defaultValue false
   */
  isCovered?: boolean;
};

/**
 * 預けた送信の様子と、直前の送信の失敗を伝える。
 *
 * @remarks
 * 結果が分からない送信には、`failureTitle` を見出しにしません。出すものが無ければ、
 * 目に見える物は描きません。空の `role="status"` だけは置き続けます。文と同時に置くと、読み上げられない
 * ことがあります。
 */
export function HeldNotice({ held, failureTitle, isCovered = false }: HeldNoticeProps) {
  const { state, outcomeOpen, isChecking, isUnverifiable, earlierCompletions, recheck } = held;
  const formError = state.status === "error" ? state.formError : null;
  const isEarlierUnknown = isUnverifiable && formError === null;

  return (
    <>
      <div className="empty:absolute" role="status">
        {earlierCompletions > 0 && !isCovered ? (
          <FormFeedback role="none" title="前の送信は届いていました" />
        ) : null}
      </div>
      <div className="empty:absolute" role="status">
        {isChecking && !isCovered ? (
          <p className="text-muted-foreground text-sm">前の送信を確かめています…</p>
        ) : null}
      </div>
      {!isCovered && (isEarlierUnknown || formError !== null) ? (
        <FormFeedback
          description={isEarlierUnknown ? UNVERIFIABLE_MESSAGE : formError}
          title={
            isEarlierUnknown
              ? UNVERIFIABLE_TITLE
              : submissionFailureTitle(outcomeOpen, failureTitle)
          }
          variant="destructive"
        >
          {isUnverifiable ? (
            <Button onClick={recheck} size="sm" type="button" variant="outline">
              もう一度確かめる
            </Button>
          ) : null}
        </FormFeedback>
      ) : null}
    </>
  );
}
