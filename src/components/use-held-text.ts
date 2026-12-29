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
