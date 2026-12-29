"use client";

import { useCallback, useOptimistic, useState } from "react";

import { heldTextOf } from "@/model/held-submission/held-form";

import type { HeldFill } from "./held-desk";

type Typed = { readonly text: string; readonly fill: HeldFill | null };

/** {@link useHeldText} が返すもの。 */
export type HeldText = {
  /** 欄に見せる文。 */
  readonly text: string;
  /** 打った文を残す。 */
  readonly keep: (text: string) => void;
  /** 送る文を、送り終わる前から見せ、終わった後も残す。form の action の中で呼ぶ。 */
  readonly keepSent: (text: string) => void;
};

/**
 * 送信を預ける form の、文の欄 1 つの値を持つ。
 *
 * @remarks
 * 打った文と送った文は、欄に入れる中身が替わると捨て、替わった中身を見せます。
 *
 * @param fill - 欄に入れる中身
 * @param name - 欄の名前
 * @returns 欄に見せる文と、文を残す操作
 */
export function useHeldText(fill: HeldFill | null, name: string): HeldText {
  const [kept, setKept] = useState<Typed | null>(null);
  const [sent, setSent] = useOptimistic<Typed | null>(null);
  const typed = [sent, kept].find((candidate) => candidate?.fill === fill);

  return {
    text: typed?.text ?? heldTextOf(fill?.content ?? [], name),
    keep: useCallback((text) => setKept({ text, fill }), [fill]),
    keepSent: useCallback(
      (text) => {
        setSent({ text, fill });
        setKept({ text, fill });
      },
      [fill, setSent],
    ),
  };
}
