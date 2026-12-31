"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { useFocusHandover } from "@/components/use-focus-handover";
import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import type { LoadEarlierState } from "./load-earlier.definition";

type Phase = "idle" | "loading" | "failed" | "viewer-changed";

const VIEWER_CHANGED_MESSAGE = "ログインしている人が変わりました。画面を読み込み直してください。";

/** {@link useLoadEarlier} の指定。 */
export type LoadEarlierOptions<T> = {
  /** 以前の分が残っているか。 */
  readonly hasEarlier: boolean;
  /** 押す前から、以前の分を読めていないか。 */
  readonly isUnread: boolean;
  /** 一覧を囲む枠。操作が消えるときに focus を移す。 */
  readonly frameRef: RefObject<HTMLElement | null>;
  /** 以前の分を取得する。 */
  readonly read: (signal: AbortSignal) => Promise<T>;
  /** 届いた分を一覧へ足す。 */
  readonly onRead: (value: T) => void;
  /** ログインが切れていたときに呼ぶ。 */
  readonly onSignedOut: () => void;
};

/**
 * 押されるたびに、以前の分を 1 回読む。
 *
 * @remarks
 * 失敗したら、もう一度押せる状態に戻します。画面を開いた人が替わっていたら止めて伝え、自動では
 * 開き直しません。画面を離れたら、読み込みを打ち切ります。
 *
 * @param options - 取得の手段と、届いた分の渡し先
 * @returns `LoadEarlier` へ渡す状態
 */
export function useLoadEarlier<T>({
  frameRef,
  hasEarlier,
  isUnread,
  onRead,
  onSignedOut,
  read,
}: LoadEarlierOptions<T>): LoadEarlierState {
  const [phase, setPhase] = useState<Phase>("idle");
  const abortRef = useRef<AbortController | null>(null);

  const onLoad = useCallback(() => {
    const controller = new AbortController();

    abortRef.current?.abort();
    abortRef.current = controller;
    setPhase("loading");

    read(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) {
          return;
        }

        onRead(value);
        setPhase("idle");
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        const kind = findAppError(cause)?.kind;

        if (kind === ErrorKind.UNAUTHENTICATED) {
          onSignedOut();
        }

        setPhase(kind === ErrorKind.VIEWER_CHANGED ? "viewer-changed" : "failed");
      });
  }, [onRead, onSignedOut, read]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      setPhase((current) => (current === "loading" ? "idle" : current));
    },
    [],
  );

  const isOffered = hasEarlier && phase !== "viewer-changed";

  useFocusHandover({ isOffered, withinRef: frameRef, toRef: frameRef });

  if (!hasEarlier) {
    return { status: "exhausted" };
  }

  if (phase === "viewer-changed") {
    return { status: "stopped", message: VIEWER_CHANGED_MESSAGE };
  }

  return { status: phase === "idle" && isUnread ? "failed" : phase, onLoad };
}
