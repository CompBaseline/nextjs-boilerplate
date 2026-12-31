"use client";

import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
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
  type HeldSendSignals,
  type HeldView,
} from "./held-desk";
import { usePersonalVisibility, useViewerRecheck } from "./personal-content";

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

/**
 * 送信を預けるための外とのやり取りを、中の {@link useHeldSubmission} へ渡す。
 *
 * @remarks
 * `components` は通信もブラウザの保存も持たないため、app がここへ渡します。
 */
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
  /**
   * 送信の成立を見せた後も、送った中身を画面に残すか。残した中身は、画面が隠れるか、読み直すときに捨てる。
   *
   * @defaultValue false
   */
  readonly keepsCompleted?: boolean;
  readonly deliver: HeldDeliver<T, TField>;
};

/** 欄を持つ form に渡す props。 */
export type HeldFormProps = {
  readonly ref: RefObject<HTMLFormElement | null>;
  readonly autoComplete: "off" | undefined;
  readonly onInput: () => void;
  readonly tabIndex: -1;
};

/** ボタンの押下。押したボタンは、押しても focus が乗らないブラウザーがあるので、`document.activeElement` では分からない。 */
export type HeldPress = {
  readonly currentTarget: Element;
};

/** {@link useHeldSubmission} が返すもの。 */
export type HeldSubmission<T, TField extends string> = {
  /** 直前の送信の結果。 */
  readonly state: ActionState<T, TField>;
  /** 封を頼んでいるか、送信の答えを待っているか。 */
  readonly isPending: boolean;
  /** 結果の定まらない送信が残っているか。true のあいだ、欄を変えさせない。 */
  readonly outcomeOpen: boolean;
  /** 画面が隠れているか、まだ現れていないか。 */
  readonly isAway: boolean;
  /** 前の送信を開けてもらっているか。 */
  readonly isChecking: boolean;
  /** 前の送信を確かめられず、送信を受けられないか。 */
  readonly isUnverifiable: boolean;
  /** 欄に入れる中身。別の値になったら欄へ入れる。まだ何も指していなければ null。 */
  readonly fill: HeldFill | null;
  /** 捨てた中身をブラウザーが欄へ書き戻すのを防ぎ、押したボタンが消えたときに focus を受ける props。欄を持つ form に渡す。 */
  readonly formProps: HeldFormProps;
  /** 前に送った物が成立していたと分かった回数。 */
  readonly earlierCompletions: number;
  /** 送る。終わるまで解決しない。form の action か transition の中で呼ぶ。 */
  readonly send: (content: HeldContent, signals?: HeldSendSignals) => Promise<void>;
  /** いま送っても、ほかの送信を扱っていて捨てるかを答える。描き直す前の画面が呼んでも、いまの様子で答える。 */
  readonly ignoresSend: () => boolean;
  readonly recheck: (press: HeldPress) => void;
  readonly revise: (press: HeldPress) => void;
};

/**
 * 送信に封をしてタブに預けてから送り、結果が分かるまで残す。
 *
 * @remarks
 * 画面を離れて戻ると、本人にだけ前の内容を戻します。戻しただけでは送りません。
 *
 * ログインの理由で断られたら、囲んでいる区画に、いまの人を確かめさせます。
 *
 * 欄を持つ form には `formProps` を渡し、`fill` が替わったら欄へ入れてください。成立した後に画面を移すなら、
 * `send` の `onCompleted` で行います。Server Action が `redirect` すると、控えが結果の分からないまま残ります。
 *
 * 使い方は [README](README.md)。
 *
 * @typeParam T - 成立したときに返る値
 * @typeParam TField - 誤りを返せる項目の名前
 * @returns 送信の様子と、送る操作
 * @throws {@link HeldPortsProvider} の外で呼んだとき
 */
export function useHeldSubmission<T, TField extends string = string>({
  operation,
  target = null,
  seat: { person, heldKey },
  conflict,
  keepsCompleted = false,
  deliver,
}: HeldSubmissionOptions<T, TField>): HeldSubmission<T, TField> {
  const { ports, pair, subscribeSwept } = useOutside();
  const { isShown, readIsShown } = usePersonalVisibility();
  const recheckViewer = useViewerRecheck();
  const [view, setView] = useState<HeldView<T, TField>>(blankView);
  /** 送る相手が替わったら入れる、空の中身。null に戻すと、前の相手へ打った文が、新しい相手の欄に出る。 */
  const [emptied, setEmptied] = useState<HeldFill | null>(null);
  const desk = useMemo(
    () =>
      createHeldDesk<T, TField>({
        subject: { operation, target, person },
        heldKey,
        conflict,
        ports,
        isShown: readIsShown,
        keepsCompleted,
        recheckViewer,
        onChange: setView,
      }),
    [
      operation,
      target,
      person,
      heldKey,
      conflict,
      ports,
      readIsShown,
      keepsCompleted,
      recheckViewer,
    ],
  );

  const [acceptedRevision, setAcceptedRevision] = useOptimistic<number | null>(null);
  const [seenDesk, setSeenDesk] = useState(desk);

  if (seenDesk !== desk) {
    setSeenDesk(desk);
    setView(blankView());
    setEmptied({ content: null });
  }

  useLayoutEffect(() => {
    /** ページが隠れる前に、戻した内容を画面から消し終える。ブラウザーは、隠れた時の画面をそのまま取っておくため。 */
    const leavePage = () => flushSync(desk.leave);
    /** 画面が見えたことを伝える。 */
    const appear = () => void desk.appear();
    window.addEventListener("pagehide", leavePage);
    window.addEventListener("pageshow", appear);

    return () => {
      window.removeEventListener("pagehide", leavePage);
      window.removeEventListener("pageshow", appear);
      desk.leave();
    };
  }, [desk]);

  const { form, keepFocus, keepCurrentFocus } = useFocusKeeping(isShown);

  useLayoutEffect(() => {
    if (isShown) {
      void desk.appear();
      return;
    }

    keepCurrentFocus();
    desk.conceal();
  }, [desk, isShown, keepCurrentFocus]);

  useEffect(() => {
    if (pair === null) return;

    keepCurrentFocus();
    void desk.changePair();
  }, [desk, keepCurrentFocus, pair]);

  useEffect(() => subscribeSwept((key) => void desk.sweep(key)), [desk, subscribeSwept]);

  const { phase, revision, outcomeOpen, state, earlierCompletions } = view;
  const fill = view.fill ?? emptied;
  const restoring = useStoppedRestoring(
    phase === "sending" || phase === "restored" || (fill !== null && fill.content !== null),
  );

  return {
    state,
    isPending: phase === "sealing" || phase === "sending" || acceptedRevision === revision,
    outcomeOpen,
    isAway: phase === "resting",
    isChecking: phase === "checking",
    isUnverifiable: phase === "unverifiable",
    fill,
    formProps: { ...restoring, ref: form, tabIndex: -1 },
    earlierCompletions,
    send: useCallback(
      (content, signals) =>
        desk.send(content, revision, deliver, {
          ...signals,
          onAccepted: () => {
            setAcceptedRevision(revision);
            signals?.onAccepted?.();
          },
        }),
      [deliver, desk, revision, setAcceptedRevision],
    ),
    ignoresSend: useCallback(() => desk.ignoresSend(revision), [desk, revision]),
    recheck: useCallback(
      (press) => {
        keepFocus(press);
        void desk.recheck(revision);
      },
      [desk, keepFocus, revision],
    ),
    revise: useCallback(
      (press) => {
        keepFocus(press);
        void desk.revise(revision);
      },
      [desk, keepFocus, revision],
    ),
  };
}

/**
 * 結果が決まったとサーバーが答えた控えを、確かめ直さずにこのタブから消す。
 *
 * @remarks
 * 控えの保存キーは人ごとに違うので、ほかの人の控えは消えません。消せなければ、期限の掃除が消します。
 *
 * @param heldKey - 消す控えの保存キー。空なら何もしない
 * @throws {@link HeldPortsProvider} の外で呼んだとき
 */
export function useHeldRemoval(heldKey: string): void {
  const { ports } = useOutside();

  useEffect(() => {
    if (heldKey === "") return;

    const reading = ports.readItem(heldKey);
    if (reading.kind === "read" && reading.value !== null) {
      ports.removeItem(heldKey, reading.value);
    }
  }, [heldKey, ports]);
}

/**
 * 外とのやり取りを読む。
 *
 * @returns {@link HeldPortsProvider} が渡した物
 * @throws {@link HeldPortsProvider} の外で呼んだとき
 */
function useOutside(): Outside {
  const outside = use(HeldPortsContext);
  if (outside === null) {
    throw new Error("HeldPortsProvider の外で送信を預けようとしました");
  }

  return outside;
}

/**
 * 押したボタンか focus のあった要素が消えて、focus がどこにも無くなったら、form へ移す。
 *
 * @remarks
 * ほかの所へ移った利用者からは奪いません。中身が見えない間は移さず、見えたときに移します。
 *
 * 覚えた要素は、次の描画で消えたかを見て忘れます。覚えてから消す処理を呼ぶ effect は、この hook より
 * 後に置きます。
 *
 * @param isShown - 中身が見えているか
 * @returns form に渡す ref と、ボタンが押された時に呼ぶ関数、いま focus のある要素を覚える関数
 */
function useFocusKeeping(isShown: boolean) {
  const form = useRef<HTMLFormElement>(null);
  const watched = useRef<Element | null>(null);
  const isLost = useRef(false);

  useLayoutEffect(() => {
    if (watched.current?.isConnected === false) isLost.current = true;
    watched.current = null;
    if (!isLost.current || !isShown) return;

    isLost.current = false;
    if (document.activeElement === document.body) {
      form.current?.focus({ preventScroll: true });
    }
  });

  return {
    form,
    keepFocus: useCallback(({ currentTarget }: HeldPress) => {
      watched.current = currentTarget;
    }, []),
    keepCurrentFocus: useCallback(() => {
      if (document.activeElement !== document.body) watched.current = document.activeElement;
    }, []),
  };
}

/**
 * 離れるときに捨てる中身を持った欄を、ブラウザーの復元から外す。
 *
 * @remarks
 * 捨てた後も外したままにし、次に打たれたら戻します。ブラウザーが欄を覚えるのは、離れた後かもしれないためです。
 *
 * @param holdsContent - 離れるときに捨てる中身を、いま持っているか
 * @returns 欄を持つ form に渡す props
 */
function useStoppedRestoring(
  holdsContent: boolean,
): Pick<HeldFormProps, "autoComplete" | "onInput"> {
  const [isStopped, setIsStopped] = useState(holdsContent);

  if (holdsContent && !isStopped) setIsStopped(true);

  return {
    autoComplete: isStopped ? "off" : undefined,
    onInput: useCallback(() => {
      if (!holdsContent) setIsStopped(false);
    }, [holdsContent]),
  };
}

/**
 * まだ何も起きていない画面の様子を作る。
 *
 * @typeParam T - 成立したときに返る値
 * @typeParam TField - 誤りを返せる項目の名前
 * @returns 画面の様子
 */
function blankView<T, TField extends string>(): HeldView<T, TField> {
  return {
    phase: "resting",
    revision: 0,
    outcomeOpen: false,
    state: idleActionState(),
    fill: null,
    earlierCompletions: 0,
  };
}
