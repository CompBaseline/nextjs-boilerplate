"use client";

import { useCallback, useEffect, useState } from "react";

import type { HeldSubmission } from "@/components/use-held-submission";
import {
  type SubmissionConfirmation,
  useSubmissionConfirmation,
} from "@/components/use-submission-confirmation";

import { closesConfirmation } from "./campaign-feedback";
import type { CreateCampaignField, CreateCampaignState } from "./form-state";

/** {@link useHeldConfirmation} に渡す値。 */
export type HeldConfirmationOptions = {
  /** 預けた送信の、いまの様子。 */
  readonly held: Pick<
    HeldSubmission<void, CreateCampaignField>,
    "state" | "isAway" | "isChecking" | "isUnverifiable"
  >;
  /** 画面に出す形へ読み替えた結果。 */
  readonly result: CreateCampaignState;
  /** この描画で欄の中身を入れ替えるなら、その向き。入れ替えなければ null。 */
  readonly refill: "emptied" | "restored" | null;
};

/** 確認の開閉と、画面へ戻ってきたか。 */
export type HeldConfirmation = Pick<
  SubmissionConfirmation,
  "isOpen" | "isResultDismissed" | "dismissResult" | "open" | "close" | "markSent"
> & {
  /** 確認を開いたまま離れた画面へ戻り、前の送信を確かめ終えたか。欄が空になるまで真のまま。 */
  readonly hasReturned: boolean;
};

/**
 * 定義の確認の開閉を、預けた送信の様子に合わせる。
 *
 * @remarks
 * 確認を開いたままアプリの中で離れた画面に戻ると、前の送信を確かめ終えてから、残った失敗を確認の中に
 * 出します。ページを読み込み直したか、ほかのページから戻ったか、離れた画面をルーターが捨てていたときは、
 * 開きません。確認を開いたまま画面の中身が隠れ、送った内容を捨てたときも、離れたときと同じに扱います。
 *
 * @param options - 預けた送信の様子と、画面に出す結果
 * @returns 確認の開閉と、画面へ戻ってきたか
 */
export function useHeldConfirmation({
  held,
  result,
  refill,
}: HeldConfirmationOptions): HeldConfirmation {
  const [place, setPlace] = useState<"here" | "leaving" | "away">("here");
  const [isResumed, setIsResumed] = useState(false);
  const isUnsure = held.isChecking || held.isUnverifiable;
  const isEmptied = refill === "emptied";
  const isReturning = place === "away" && !held.isAway && !isUnsure;

  if (place === "leaving" && held.isAway) {
    setPlace("away");
  } else if (place !== "here" && !held.isAway && (isReturning || isEmptied)) {
    setPlace("here");
  }

  if (isEmptied && isResumed) setIsResumed(false);
  else if (isReturning && !isEmptied) setIsResumed(true);

  const onRestored = refill === "restored" ? "never" : "arrival";
  const { close, open, ...confirmation } = useSubmissionConfirmation({
    state: held.state,
    result,
    closes: closesConfirmation,
    isBlocked: isUnsure || isEmptied,
    opensOnFailure: isReturning ? "now" : onRestored,
    keepsFailure: true,
  });

  if (place === "here" && held.isAway && isEmptied && confirmation.isOpen) setPlace("away");

  useEffect(() => {
    /** 離れたことを忘れる。 */
    const forget = () => {
      setPlace("here");
      setIsResumed(false);
    };
    // 確かめ直す側より先に受ける。
    window.addEventListener("pageshow", forget, { capture: true });

    return () => window.removeEventListener("pageshow", forget, { capture: true });
  }, []);

  return {
    ...confirmation,
    hasReturned: isReturning || isResumed,
    open: useCallback(() => {
      setPlace("here");
      open();
    }, [open]),
    close: useCallback(
      (isForced = false) => {
        setPlace(isForced ? "leaving" : "here");
        close(isForced);
      },
      [close],
    ),
  };
}
