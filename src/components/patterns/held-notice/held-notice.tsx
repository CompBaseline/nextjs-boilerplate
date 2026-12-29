"use client";

import { FormFeedback } from "@/components/app-starter/form-feedback/form-feedback";
import { Button } from "@/components/design-system/action/button/button";

/** {@link HeldNotice} の props。 */
export type HeldNoticeProps = {
  /** 前の送信を開けてもらっているか。 */
  isChecking: boolean;
  /** 前の送信を確かめられず、送信を受けられないか。 */
  isUnverifiable: boolean;
  /** 前に送った物が成立していたと分かった回数。 */
  earlierCompletions: number;
  /** もう一度確かめる。 */
  onRecheck: () => void;
};

export function HeldNotice({
  isChecking,
  isUnverifiable,
  earlierCompletions,
  onRecheck,
}: HeldNoticeProps) {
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
      {isUnverifiable ? (
        <FormFeedback
          description="前の送信が届いたかどうかが分かるまで、新しい送信はできません。"
          title="前の送信を確かめられませんでした"
          variant="destructive"
        >
          <Button onClick={onRecheck} size="sm" type="button" variant="outline">
            もう一度確かめる
          </Button>
        </FormFeedback>
      ) : null}
    </>
  );
}
