"use client";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";
import type { HeldSubmission } from "@/components/use-held-submission";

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
  /** 送信が届いたか分からないときの見出し。 */
  openTitle: string;
};

/**
 * 預けた送信の様子と、直前の送信の失敗を伝える。
 *
 * @remarks
 * 結果が分からない送信には、送信できなかったと言わず、`openTitle` を見出しにします。出すものが無ければ何も描きません。
 */
export function HeldNotice({ held, failureTitle, openTitle }: HeldNoticeProps) {
  const { state, outcomeOpen, isChecking, isUnverifiable, earlierCompletions, recheck } = held;
  const formError = state.status === "error" ? state.formError : null;
  const isEarlierUnknown = isUnverifiable && formError === null;

  return (
    <>
      {earlierCompletions > 0 ? (
        <div role="status">
          <FormFeedback title="前の送信は届いていました" />
        </div>
      ) : null}
      {isChecking ? (
        <p className="text-muted-foreground text-sm" role="status">
          前の送信を確かめています…
        </p>
      ) : null}
      {isEarlierUnknown || formError !== null ? (
        <FormFeedback
          description={isEarlierUnknown ? UNVERIFIABLE_MESSAGE : formError}
          title={isEarlierUnknown ? UNVERIFIABLE_TITLE : outcomeOpen ? openTitle : failureTitle}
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
