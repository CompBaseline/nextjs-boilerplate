"use client";

import { type RefObject, useCallback, useRef } from "react";

import { isUnfocused, usePersonalFocus } from "./personal-layer";

/** {@link useConfirmationDialog} に渡す値。 */
export type ConfirmationDialogOptions = {
  /** 応答待ちか。待つ間は、画面を離れるとき以外は閉じさせない。 */
  readonly pending: boolean;
  /** 閉じる操作。画面を離れて閉じたなら、引数が真になる。 */
  readonly onDismiss: (isForced: boolean) => void;
  /** 開く操作。dialog の引き手で開くときに渡す。 */
  readonly onOpen?: () => void;
  /** 開いたときに focus があった要素へ戻せなければ、代わりに focus を移す要素。 */
  readonly openerRef: RefObject<HTMLElement | null>;
};

/** 確認の dialog に繋ぐ値。 */
export type ConfirmationDialog = {
  /** 失敗の知らせを包む要素に付ける。focus を受け取れるよう、`tabIndex={-1}` も付ける。 */
  readonly failureRef: RefObject<HTMLDivElement | null>;
  readonly onOpenChange: (nextOpen: boolean, isForced?: boolean) => void;
  readonly onOpenAutoFocus: (event: Event) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
};

/**
 * 送信の確認を、dialog の開閉と focus に繋ぐ。
 *
 * @remarks
 * 失敗の知らせがあるときに開くと、focus をその知らせへ移します。
 *
 * @param options - 応答待ちか、開閉の操作、focus の戻し先
 * @returns dialog に繋ぐ値
 */
export function useConfirmationDialog({
  onDismiss,
  onOpen,
  openerRef,
  pending,
}: ConfirmationDialogOptions): ConfirmationDialog {
  const failureRef = useRef<HTMLDivElement>(null);
  const returnRef = useRef<Element | null>(null);
  const { runWhenShown, readFocused } = usePersonalFocus();

  const onOpenChange = useCallback(
    (nextOpen: boolean, isForced = false) => {
      if (nextOpen) onOpen?.();
      else if (isForced || !pending) onDismiss(isForced);
    },
    [onDismiss, onOpen, pending],
  );

  const onOpenAutoFocus = useCallback(
    (event: Event) => {
      returnRef.current = readFocused();
      if (failureRef.current === null) return;

      event.preventDefault();
      runWhenShown(() => failureRef.current?.focus());
    },
    [readFocused, runWhenShown],
  );

  const onCloseAutoFocus = useCallback(
    (event: Event) => {
      const isReturnable = returnRef.current !== document.body && returnRef.current?.isConnected;
      if (isReturnable) return;

      event.preventDefault();
      runWhenShown((isDelayed) => {
        if (isDelayed && !isUnfocused(document.activeElement)) return;

        openerRef.current?.focus();
      });
    },
    [openerRef, runWhenShown],
  );

  return { failureRef, onOpenChange, onOpenAutoFocus, onCloseAutoFocus };
}
