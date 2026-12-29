"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ActionState } from "@/model/action-state";

import { useActionResultFreshness } from "./use-action-result-freshness";

/** 確認の開閉と、届いた結果をいま出してよいか。 */
export type SubmissionConfirmation = {
  /** 確認を開いているか。 */
  readonly isOpen: boolean;
  /** この描画で結果が入れ替わったか。 */
  readonly isResultNew: boolean;
  /** 結果を下げたか。 */
  readonly isResultDismissed: boolean;
  /** 結果を下げる。 */
  readonly dismissResult: () => void;
  /** 確認を開く。 */
  readonly open: () => void;
  /** 確認を閉じ、読まれた失敗を下げる。画面を離れて閉じるなら、引数を真にする。 */
  readonly close: (isForced?: boolean) => void;
  /** 送ることを知らせる。送るたびに、送信より先に呼ぶ。 */
  readonly markSent: () => void;
};

/** {@link useSubmissionConfirmation} に渡す値。 */
export type SubmissionConfirmationOptions<TState> = {
  /** `useActionState` が返す現在の結果。同じ値かどうかで、新しく届いたかを見る。 */
  readonly state: TState;
  /**
   * 画面に出す形へ読み替えた結果。
   *
   * @defaultValue `state`
   */
  readonly result?: TState;
  /** 結果が返ったときに確認を閉じるか。 */
  readonly closes: (result: TState) => boolean;
};

/**
 * 確認から送る form の、確認の開閉を持つ。
 *
 * @remarks
 * 画面を離れて閉じた後に失敗が届くと、確認を開き直します。画面を離れて閉じるだけでは、まだ
 * 読まれていない失敗を下げません。欄についての失敗は、欄の横に残すため、閉じても下げません。
 *
 * @typeParam TState - `useActionState` が返す結果の型
 * @param options - 結果と、その読み方
 * @returns 確認の開閉と、結果の扱い
 */
export function useSubmissionConfirmation<TState extends ActionState<unknown>>({
  state,
  result = state,
  closes,
}: SubmissionConfirmationOptions<TState>): SubmissionConfirmation {
  const [isOpen, setIsOpen] = useState(false);
  const isFailureReadRef = useRef(false);
  const { dismiss, dismissed, resultIsNew } = useActionResultFreshness(state);
  const isClosing = closes(result);
  const isAboutField =
    result.status === "error" && Object.keys(result.fieldErrors ?? {}).length > 0;

  if (resultIsNew && isClosing) {
    setIsOpen(false);
  } else if (resultIsNew && state.status === "error") {
    setIsOpen(true);
  }

  useEffect(() => {
    if (isOpen && state.status === "error") isFailureReadRef.current = true;
  }, [isOpen, state]);

  const open = useCallback(() => {
    if (isClosing || isAboutField) dismiss();
    setIsOpen(true);
  }, [dismiss, isAboutField, isClosing]);

  const close = useCallback(
    (isForced = false) => {
      setIsOpen(false);
      if (isAboutField) return;
      if (!isForced || isFailureReadRef.current) dismiss();
    },
    [dismiss, isAboutField],
  );

  const markSent = useCallback(() => {
    isFailureReadRef.current = false;
  }, []);

  return {
    isOpen,
    isResultNew: resultIsNew,
    isResultDismissed: dismissed,
    dismissResult: dismiss,
    open,
    close,
    markSent,
  };
}
