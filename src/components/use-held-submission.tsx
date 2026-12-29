"use client";

import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { type ActionState, idleActionState } from "@/model/action-state";
import type { HeldSeat } from "@/model/held-submission/held-form";
import type { HeldContent } from "@/model/held-submission/held-value";
import type { ConflictMeaning } from "@/model/idempotency-key";

import {
  createHeldDesk,
  type HeldDeliver,
  type HeldFill,
  type HeldPorts,
  type HeldView,
} from "./held-desk";

type Outside = {
  readonly ports: HeldPorts;
  readonly pair: string | null;
  readonly subscribeSwept: (listener: (key: string) => void) => () => void;
};

const HeldPortsContext = createContext<Outside | null>(null);

/** {@link HeldPortsProvider} の props。 */
export type HeldPortsProviderProps = {
  readonly ports: HeldPorts;
  /** 最後に読んだ、ログインの印の組。まだ読んでいなければ null。 */
  readonly pair: string | null;
  /** 期限の掃除が消した保存キーの知らせを受ける。返す関数でやめる。 */
  readonly subscribeSwept: (listener: (key: string) => void) => () => void;
  readonly children: ReactNode;
};

export function HeldPortsProvider({
  ports,
  pair,
  subscribeSwept,
  children,
}: HeldPortsProviderProps) {
  const outside = useMemo(() => ({ ports, pair, subscribeSwept }), [ports, pair, subscribeSwept]);

  return <HeldPortsContext value={outside}>{children}</HeldPortsContext>;
}

/** {@link useHeldSubmission} の指定。 */
export type HeldSubmissionOptions<T, TField extends string> = {
  /** 操作の名前。`model/held-submission/operations.ts` に宣言したもの。 */
  readonly operation: string;
  /**
   * 送る相手や物の識別子。
   *
   * @defaultValue null
   */
  readonly target?: string | null;
  /** この送信を預ける場所。サーバーが決めて渡す。 */
  readonly seat: HeldSeat;
  /** 送信先が競合（409）を何に充てているか。 */
  readonly conflict: ConflictMeaning;
  readonly deliver: HeldDeliver<T, TField>;
};

/** {@link useHeldSubmission} が返すもの。 */
export type HeldSubmission<T, TField extends string> = {
  /** 直前の送信の結果。 */
  readonly state: ActionState<T, TField>;
  /** 封を頼んでいるか、送信の答えを待っているか。 */
  readonly isPending: boolean;
  /** 結果の定まらない送信が残っているか。true のあいだ、欄を変えさせない。 */
  readonly outcomeOpen: boolean;
  /** 前の送信を開けてもらっているか。 */
  readonly isChecking: boolean;
  /** 前の送信を確かめられず、送信を受けられないか。 */
  readonly isUnverifiable: boolean;
  /** 欄に入れる中身。別の値になったら欄へ入れる。まだ何も指していなければ null。 */
  readonly fill: HeldFill | null;
  /** 前に送った物が成立していたと分かった回数。 */
  readonly earlierCompletions: number;
  /** 送る。`onAccepted` は、受け付けたときだけ、その場で呼ぶ。終わるまで解決しない。 */
  readonly send: (content: HeldContent, onAccepted?: () => void) => Promise<void>;
  readonly recheck: () => void;
  readonly revise: () => void;
};

export function useHeldSubmission<T, TField extends string = string>({
  operation,
  target = null,
  seat: { person, heldKey },
  conflict,
  deliver,
}: HeldSubmissionOptions<T, TField>): HeldSubmission<T, TField> {
  const outside = use(HeldPortsContext);
  if (outside === null) {
    throw new Error("HeldPortsProvider の外で送信を預けようとしました");
  }

  const { ports, pair, subscribeSwept } = outside;
  const [view, setView] = useState<HeldView<T, TField>>(() => blankView(null));
  const desk = useMemo(
    () =>
      createHeldDesk<T, TField>({
        subject: { operation, target, person },
        heldKey,
        conflict,
        ports,
        onChange: setView,
      }),
    [operation, target, person, heldKey, conflict, ports],
  );

  const [seenDesk, setSeenDesk] = useState(desk);

  if (seenDesk !== desk) {
    setSeenDesk(desk);
    setView(blankView({ content: null }));
  }

  useLayoutEffect(() => {
    const leavePage = () => flushSync(desk.leave);
    const appear = () => void desk.appear();
    appear();
    window.addEventListener("pagehide", leavePage);
    window.addEventListener("pageshow", appear);

    return () => {
      window.removeEventListener("pagehide", leavePage);
      window.removeEventListener("pageshow", appear);
      desk.leave();
    };
  }, [desk]);

  useEffect(() => {
    if (pair !== null) void desk.changePair();
  }, [desk, pair]);

  useEffect(() => subscribeSwept((key) => void desk.sweep(key)), [desk, subscribeSwept]);

  const { phase, revision, outcomeOpen, state, fill, earlierCompletions } = view;

  return {
    state,
    isPending: phase === "sealing" || phase === "sending",
    outcomeOpen,
    isChecking: phase === "checking",
    isUnverifiable: phase === "unverifiable",
    fill,
    earlierCompletions,
    send: useCallback(
      (content, onAccepted) => desk.send(content, revision, deliver, onAccepted),
      [deliver, desk, revision],
    ),
    recheck: useCallback(() => void desk.recheck(revision), [desk, revision]),
    revise: useCallback(() => void desk.revise(revision), [desk, revision]),
  };
}

function blankView<T, TField extends string>(fill: HeldFill | null): HeldView<T, TField> {
  return {
    phase: "resting",
    revision: 0,
    outcomeOpen: false,
    state: idleActionState(),
    fill,
    earlierCompletions: 0,
  };
}
