"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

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
  /**
   * 失敗が届いた描画で画面も替わり、読まれないまま閉じていれば、確認を開き直す。開き直したら真を返す。
   *
   * @remarks
   * 画面が替わっても残る確認が、dialog が閉じ終えたときに呼びます。
   */
  readonly reopen: () => boolean;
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
  /**
   * 確認を開いておけないか。真のあいだは、開いていれば閉じ、失敗が届いても開かない。
   *
   * @defaultValue false
   */
  readonly isBlocked?: boolean;
  /**
   * 失敗でいつ確認を開くか。`arrival` は届いたとき、`now` は残っていればこの描画で、`never` は開かない。
   *
   * @defaultValue "arrival"
   */
  readonly opensOnFailure?: "arrival" | "now" | "never";
  /**
   * 確認を閉じた後も、失敗を確認の外に出すか。真なら、閉じても下げず、次に開くときに下げる。
   *
   * @defaultValue false
   */
  readonly keepsFailure?: boolean;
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
  isBlocked = false,
  opensOnFailure = "arrival",
  keepsFailure = false,
}: SubmissionConfirmationOptions<TState>): SubmissionConfirmation {
  const [isOpen, setIsOpen] = useState(false);
  const isFailureReadRef = useRef(false);
  const isLeavingRef = useRef(false);
  const isReopenNeededRef = useRef(false);
  const { dismiss, dismissed, resultIsNew } = useActionResultFreshness(state);
  const isClosing = closes(result);
  const isAboutField =
    result.status === "error" && Object.keys(result.fieldErrors ?? {}).length > 0;

  const isOpening = opensOnFailure === "now" || (opensOnFailure === "arrival" && resultIsNew);

  if (isBlocked || (resultIsNew && isClosing)) {
    if (isOpen) setIsOpen(false);
  } else if (isOpening && !isClosing && state.status === "error" && !isOpen) {
    setIsOpen(true);
  }

  // 隠れた画面では下の effect が走らず、離れたときの印が残る。戻った画面が見える前に下ろす。
  useLayoutEffect(() => {
    isLeavingRef.current = false;
  }, []);

  useEffect(() => {
    if (!isOpen) {
      isLeavingRef.current = false;
      return;
    }

    if (state.status !== "error") return;

    // 画面が替わって閉じる操作は layout effect から届くので、同じ描画で閉じていれば、ここでは印が立っている。
    if (isLeavingRef.current) isReopenNeededRef.current = true;
    else isFailureReadRef.current = true;
  }, [isOpen, state]);

  const open = useCallback(() => {
    if (isClosing || isAboutField || keepsFailure) dismiss();
    setIsOpen(true);
  }, [dismiss, isAboutField, isClosing, keepsFailure]);

  const close = useCallback(
    (isForced = false) => {
      isLeavingRef.current = isForced;
      if (!isForced) isReopenNeededRef.current = false;
      setIsOpen(false);
      if (isAboutField || keepsFailure) return;
      if (!isForced || isFailureReadRef.current) dismiss();
    },
    [dismiss, isAboutField, keepsFailure],
  );

  const markSent = useCallback(() => {
    isFailureReadRef.current = false;
  }, []);

  const reopen = useCallback(() => {
    const isNeeded = isReopenNeededRef.current;

    isReopenNeededRef.current = false;
    if (isNeeded) setIsOpen(true);

    return isNeeded;
  }, []);

  return {
    isOpen,
    isResultNew: resultIsNew,
    isResultDismissed: dismissed,
    dismissResult: dismiss,
    open,
    close,
    markSent,
    reopen,
  };
}
