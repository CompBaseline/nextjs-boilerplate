"use client";

import {
  createContext,
  type ReactNode,
  startTransition,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";

import { ErrorKind } from "@/errors/error-kind";
import type { ActionState, FieldErrors } from "@/model/action-state";
import type { ConflictMeaning } from "@/model/idempotency-key";
import type {
  DisclosedContent,
  OpenedRecord,
  RecordedActions,
  ScreenContext,
  StoppedReply,
  SubmissionStop,
  SubmissionTerm,
  SubmissionView,
} from "@/model/submission-record";

import { knownCompletions, sendingSubmissions } from "./known-completions";
import { useSingleSubmission } from "./use-single-submission";
import { type SubmissionKey, useSubmissionKey } from "./use-submission-key";

/** 成立した送信。画面に見せたら `onShown` を呼ぶ。 */
export type SubmissionCompletion = {
  /** 送信した画面のパス。ほかの画面で見せても、見せたとは数えない。null なら、見せ始めた画面。 */
  readonly path: string | null;
  readonly onShown: () => void;
};

/** 画面が見せた成立の知らせ。 */
export type ShownCompletion = {
  readonly operation: string;
  readonly ref: string;
  readonly proof?: string;
};

/** 記録の外側の世界との口。 */
export type SubmissionRecordPorts = {
  /** 画面が成立を見せたことを知らせる。投げない。 */
  readonly reportShown: (completion: ShownCompletion) => Promise<void>;
  /** 画面を開いた人が、いまもログインしているかを確かめる。 */
  readonly isStillSignedIn: (person: string) => Promise<boolean>;
};

/** 送信を止めたこと。止めるたびに別の値になる。 */
export type SubmissionHalted = {
  readonly stop: SubmissionStop;
  /** 止めた送信。確かめる操作を止めたなら null。 */
  readonly formData: FormData | null;
  /** 確かめる操作を止めたなら、その操作の照合値。それ以外なら null。 */
  readonly ref: string | null;
  /** 続けるときに了承したことになる成立。止めた送信の前提と、止めた返事が示したものだけを含む。 */
  readonly accepted: readonly string[];
  /** `accepted` のうち、止めた送信のときに、このタブが送っている最中だった操作。 */
  readonly acceptedSending: readonly string[];
  /** 止めたのが前の操作の送り直しなら、その操作の照合値。新しい送信なら undefined。 */
  readonly resentRef: string | undefined;
};

/** 止めた送信を続けると行うこと。 */
export type SubmissionProceeding = "new" | "resend";

/** 案内が読む、記録の状態と操作。 */
export type SubmissionRecord = {
  /** 案内に出す状態。案内を出さないあいだは null。 */
  readonly view: SubmissionView | null;
  /** 直前の送信を止めたこと。止めていなければ null。 */
  readonly halted: SubmissionHalted | null;
  /** 止めた送信を続けられるなら、続けると行うこと。続けられなければ null。 */
  readonly proceeding: SubmissionProceeding | null;
  /** 結果の分からない操作で送った内容。読めなければ `unreadable`、見せない操作か状態なら null。 */
  readonly terms: readonly SubmissionTerm[] | "unreadable" | null;
  /** 直前の、確かめるか終わらせる操作が失敗した文言。無ければ null。 */
  readonly failure: string | null;
  /** 画面を開いた人と、いまログインしている人が違うか。 */
  readonly isPersonChanged: boolean;
  /** 確かめるか終わらせる操作の返事を待っているか。 */
  readonly isPending: boolean;
  /** この画面が扱う操作の相手。無ければ null。 */
  readonly target: string | null;
  /** 結果の分からない操作を、同じキーで送り直す。 */
  readonly confirm: (ref: string) => void;
  /** 結果の分からない操作を終わらせる。 */
  readonly end: (refs: readonly string[]) => void;
  /** 別の画面での成立を知ったうえで、止めた送信か、止めた確かめる操作を続ける。 */
  readonly proceed: () => void;
  /** 止めた送信をやめる。 */
  readonly dismiss: () => void;
  /** 止めた送信の内容が画面と合わなくなるときに、続けられなくする。続けられない理由で止めたなら、何もしない。 */
  readonly withdraw: () => void;
  /** 直前に片付いた操作の照合値。片付くたびに別の値になる。まだ無ければ null。 */
  readonly releasedRefs: readonly string[] | null;
  /** 状態が伝える成立を、画面に見せたと記録する。 */
  readonly acknowledge: (ref: string) => void;
  /** 案内を、確認の中に出しているか。 */
  readonly isInDialog: boolean;
  /** 確認の中に案内を出し始める。返す関数でやめる。 */
  readonly moveToDialog: () => () => void;
};

/** 送信 1 回の前提。 */
type SubmissionPremise = {
  /** サーバーへ送る前提。このタブが送っている最中の操作も、知っている成立に数える。 */
  readonly context: ScreenContext;
  /** 前提のうち、このタブが送っている最中というだけで入れた操作。成立するとは限らない。 */
  readonly sending: readonly string[];
};

type RecordInternals = {
  readonly premiseOf: (accepted?: readonly string[]) => SubmissionPremise;
  readonly markSending: (isSending: boolean) => void;
  readonly halt: (
    reply: StoppedReply,
    stopped?: Partial<
      Pick<SubmissionHalted, "formData" | "ref"> & { readonly premise: SubmissionPremise }
    >,
  ) => void;
  readonly settle: (view: SubmissionView | null) => void;
  readonly complete: (ref: string, proof: string) => SubmissionCompletion;
  readonly connect: (send: SubmissionSender) => () => void;
};

/** 始める送信。 */
type Submission = {
  readonly formData: FormData;
  /** 続けるときに了承した成立。新しく押したなら省く。 */
  readonly accepted?: readonly string[];
  /** 結果の分からない送信の送り直しなら true。 */
  readonly isResend?: boolean;
};

/** 照合値で指す、前の操作の送り直し。 */
type Resend = Pick<Submission, "accepted"> & { readonly ref: string };

type SubmissionSender = (submission: Submission) => void;

/** 前の操作を確かめた送り直しが、409 で拒まれたときの文言。まだ処理中なのか、拒まれたのかは分からない。 */
export const UNCONFIRMED_MESSAGE =
  "まだ結果を確かめられませんでした。しばらくしてから、もう一度確かめてください。";

const UNRECORDED: SubmissionView = { state: "none", marks: [] };

const SubmissionRecordContext = createContext<(SubmissionRecord & RecordInternals) | null>(null);

/** {@link SubmissionRecordProvider} の props。 */
export type SubmissionRecordProviderProps = {
  /** 操作の名前。サーバーが記録に使う名前と同じ値にする。 */
  operation: string;
  /** 画面を開いたときの記録。人を言い切れなければ null。 */
  opened: OpenedRecord | null;
  /** 記録を取る操作の Server Action。 */
  actions: RecordedActions<ActionState<unknown>>;
  ports: SubmissionRecordPorts;
  /**
   * この画面が扱う操作の相手。相手の無い操作では省く。
   *
   * @defaultValue null
   */
  target?: string | null;
  /**
   * 記録した内容を、案内で見せる行にする。読めなければ null を返す。内容を見せない操作では省く。
   * 描画のたびに作り直さず、同じ関数を渡す。
   */
  readTerms?: (disclosed: DisclosedContent) => readonly SubmissionTerm[] | null;
  /** 案内と、送信する form を含む木。 */
  children: ReactNode;
};

/**
 * 1 つの操作の送信の記録を持ち、案内と form に配る。
 *
 * @remarks
 * 画面の中身を読めなくても案内が残る位置に置きます。使い方は [README](./README.md#operations) を参照。
 */
export function SubmissionRecordProvider({
  operation,
  opened,
  actions,
  ports,
  target = null,
  readTerms,
  children,
}: SubmissionRecordProviderProps) {
  const [person] = useState(opened?.person ?? "");
  const screenKnown = useRef<ReadonlySet<string>>(new Set(opened?.view.marks));
  const sender = useRef<SubmissionSender | null>(null);
  const [view, setView] = useState(opened?.view ?? UNRECORDED);
  const [seenOpened, setSeenOpened] = useState(opened);
  const [completedRef, setCompletedRef] = useState<string | null>(null);
  const [halted, setHalted] = useState<SubmissionHalted | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [releasedRefs, setReleasedRefs] = useState<readonly string[] | null>(null);
  const [hasOtherPerson, setHasOtherPerson] = useState(false);
  const [isInDialog, setIsInDialog] = useState(false);
  const [isSending, markSending] = useOptimistic(false);
  const [isPending, startPending] = useTransition();
  const isPersonChanged = hasOtherPerson || (opened !== null && opened.person !== person);

  if (seenOpened !== opened) {
    setSeenOpened(opened);
    if (opened !== null && opened.person === person) setView(opened.view);
  }

  const { reportShown, isStillSignedIn } = ports;

  useEffect(() => {
    if (person === "") return;

    let latest = 0;
    /** ログインしている人が替わっていないかを確かめる。確かめが重なれば、最後のものだけを使う。 */
    const check = async () => {
      if (document.visibilityState !== "visible") return;

      latest += 1;
      const turn = latest;
      try {
        const isSame = await isStillSignedIn(person);
        if (turn === latest) setHasOtherPerson(!isSame);
      } catch {
        // 確かめられなくても、送る前にサーバーが同じことを確かめる。
      }
    };
    /**
     * 戻る操作で画面がそのまま復元されたときに、確かめる。
     *
     * @param event - 画面の表示の通知
     */
    const checkRestored = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", checkRestored);

    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", checkRestored);
    };
  }, [person, isStillSignedIn]);

  const premiseOf = useCallback(
    (accepted?: readonly string[]): SubmissionPremise => {
      const known = accepted ?? [...screenKnown.current, ...knownCompletions];

      return {
        context: { person, known },
        sending: known.filter(
          (ref) => sendingSubmissions.has(ref) && !screenKnown.current.has(ref),
        ),
      };
    },
    [person],
  );
  const clearResult = useCallback(() => {
    setHalted(null);
    setFailure(null);
  }, []);
  const withdraw = useCallback(() => {
    setHalted((current) => (current?.stop === "outdated" ? null : current));
  }, []);
  const halt = useCallback<RecordInternals["halt"]>(
    (reply, { formData = null, premise, ref = null } = {}) => {
      const marks = reply.view?.marks ?? [];
      setHalted({
        stop: reply.stop,
        formData,
        ref,
        accepted: [...new Set([...(premise?.context.known ?? []), ...marks])],
        acceptedSending: (premise?.sending ?? []).filter((sending) => !marks.includes(sending)),
        resentRef: ref ?? unsettledRefOf(reply.view),
      });
      setFailure(null);
      if (formData !== null) setCompletedRef(null);
      if (reply.view !== null) setView(reply.view);
    },
    [],
  );
  const settle = useCallback(
    (next: SubmissionView | null) => {
      clearResult();
      if (next !== null) setView(next);
    },
    [clearResult],
  );
  const acknowledge = useCallback(
    (ref: string, proof?: string) => {
      knownCompletions.add(ref);
      void reportShown({ operation, ref, ...(proof === undefined ? {} : { proof }) });
    },
    [operation, reportShown],
  );
  const complete = useCallback(
    (ref: string, proof: string): SubmissionCompletion => {
      clearResult();
      setCompletedRef(ref);

      return { path: window.location.pathname, onShown: () => acknowledge(ref, proof) };
    },
    [acknowledge, clearResult],
  );
  const connect = useCallback((send: SubmissionSender) => {
    sender.current = send;

    return () => {
      sender.current = null;
    };
  }, []);

  const moveToDialog = useCallback(() => {
    setIsInDialog(true);

    return () => setIsInDialog(false);
  }, []);

  const startResend = useCallback(
    ({ ref, accepted }: Resend) => {
      startPending(async () => {
        const premise = premiseOf(accepted);
        const { context } = premise;
        const stopped = { premise, ref };
        const reserved = await actions.reserve(context, { ref });
        if (reserved.status === "stopped") return halt(reserved, stopped);
        if (reserved.status === "rejected") return setFailure(failureOf(reserved.state));

        const { attempt } = reserved;
        const sent = await actions.send({ ...context, ref: reserved.ref, attempt }, null);
        if (sent.status === "stopped") return halt(sent, stopped);
        if (sent.status === "failed") {
          settle(sent.view);

          return setFailure(
            sent.state.status === "error" && sent.state.kind === ErrorKind.CONFLICT
              ? UNCONFIRMED_MESSAGE
              : failureOf(sent.state),
          );
        }

        settle({ state: "completed", ref: sent.ref, receipt: null, marks: [] });
        setReleasedRefs([sent.ref]);
      });
    },
    [actions, premiseOf, halt, settle],
  );
  const resend = useSingleSubmission(startResend, isPending);
  const confirm = useCallback((ref: string) => resend({ ref }), [resend]);
  const end = useCallback(
    (refs: readonly string[]) => {
      startPending(async () => {
        const ended = await actions.end(person, refs);
        if (ended.status === "stopped") return halt(ended);

        settle(ended.view);
        setReleasedRefs(refs);
      });
    },
    [actions, person, halt, settle],
  );
  const terms = useMemo(() => termsOf(view, readTerms), [readTerms, view]);
  const proceeding = proceedingOf(halted, view, terms !== "unreadable");
  const proceed = useCallback(() => {
    if (halted === null || proceeding === null) return;

    const { acceptedSending, formData, ref } = halted;
    const accepted = halted.accepted.filter(
      (mark) => !acceptedSending.includes(mark) || knownCompletions.has(mark),
    );
    screenKnown.current = new Set(accepted.filter((mark) => !acceptedSending.includes(mark)));
    if (formData !== null) {
      const isResend = proceeding === "resend";
      startTransition(() => sender.current?.({ formData, accepted, isResend }));
    }
    if (ref !== null) resend({ ref, accepted });
  }, [halted, proceeding, resend]);

  const isShowing =
    !isSending && !(view.state === "completed" && view.ref === completedRef) && !isPersonChanged;
  const value = useMemo(
    () => ({
      view: isShowing ? view : null,
      halted: isSending ? null : halted,
      proceeding: isSending ? null : proceeding,
      terms: isShowing ? terms : null,
      failure,
      isPersonChanged,
      isPending,
      target,
      confirm,
      end,
      proceed,
      dismiss: clearResult,
      withdraw,
      acknowledge,
      isInDialog,
      moveToDialog,
      premiseOf,
      markSending,
      halt,
      settle,
      complete,
      releasedRefs,
      connect,
    }),
    [
      isShowing,
      view,
      isSending,
      halted,
      proceeding,
      terms,
      failure,
      isPersonChanged,
      isPending,
      target,
      confirm,
      end,
      proceed,
      clearResult,
      withdraw,
      acknowledge,
      isInDialog,
      moveToDialog,
      premiseOf,
      markSending,
      halt,
      settle,
      complete,
      releasedRefs,
      connect,
    ],
  );

  return (
    <SubmissionRecordContext.Provider value={value}>{children}</SubmissionRecordContext.Provider>
  );
}

/**
 * 止めた返事に、片付いていない自分の操作があれば、その照合値を取り出す。
 *
 * @param view - 止めた返事が示した状態
 * @returns 照合値。無ければ undefined
 */
function unsettledRefOf(view: SubmissionView | null): string | undefined {
  switch (view?.state) {
    case "sent":
      return view.ref;
    case "parallel":
      return view.refs[0];
    default:
      return undefined;
  }
}

/**
 * 結果の分からない操作で送った内容を、案内で見せる行にする。
 *
 * @param view - 記録の状態
 * @param readTerms - 内容を行にする関数。見せない操作では省かれる
 * @returns 行。渡されていないか読めなければ `unreadable`、見せない操作か状態なら null
 */
function termsOf(
  view: SubmissionView,
  readTerms: SubmissionRecordProviderProps["readTerms"],
): SubmissionRecord["terms"] {
  if (readTerms === undefined || view.state !== "sent") return null;

  return (view.disclosed === undefined ? null : readTerms(view.disclosed)) ?? "unreadable";
}

/**
 * 止めた送信を、続けられるか決める。
 *
 * @remarks
 * 送り直しは、止めたときの記録が期限内に残り、内容を読めるときだけ続けられる。終わらせる操作は続けられない。
 *
 * @param halted - 止めたこと
 * @param view - いまの記録の状態
 * @param isReadable - 送った内容を読めるか。見せない操作では真
 * @returns 続けると行うこと。続けられなければ null
 */
function proceedingOf(
  halted: SubmissionHalted | null,
  view: SubmissionView,
  isReadable: boolean,
): SubmissionProceeding | null {
  if (halted?.stop !== "outdated") return null;
  if (halted.formData === null && halted.ref === null) return null;
  if (halted.resentRef === undefined) return "new";

  return view.state === "sent" && view.ref === halted.resentRef && !view.expired && isReadable
    ? "resend"
    : null;
}

/**
 * 失敗の文言を取り出す。
 *
 * @param state - 操作の結果
 * @returns 全体の文言。無ければ、欄の文言の最初のもの。どちらも無ければ null
 */
function failureOf(state: ActionState<unknown>): string | null {
  if (state.status !== "error") return null;

  const fieldErrors: FieldErrors = state.fieldErrors ?? {};

  return state.formError ?? Object.values(fieldErrors).flatMap((list) => list ?? [])[0] ?? null;
}

/**
 * 送信の記録の状態と操作を読む。
 *
 * @returns 記録の状態と操作
 * @throws {@link SubmissionRecordProvider} の外で呼ばれたとき
 */
export function useSubmissionRecord(): SubmissionRecord {
  return useRecordInternals();
}

/**
 * 記録の内側の口まで含めて読む。
 *
 * @returns 記録の状態と、form が使う口
 * @throws {@link SubmissionRecordProvider} の外で呼ばれたとき
 */
function useRecordInternals(): SubmissionRecord & RecordInternals {
  const found = useContext(SubmissionRecordContext);

  if (found === null) {
    throw new Error("SubmissionRecordProvider の外で送信の記録を読もうとしました");
  }

  return found;
}

/** {@link useRecordedSubmission} の指定。 */
export type RecordedSubmissionOptions<TState> = {
  readonly actions: RecordedActions<TState>;
  /** まだ送信していない状態。送信を止めたときも、この状態に戻す。 */
  readonly initial: TState;
  /** 送信先が競合（409）を何に充てているか。 */
  readonly conflict: ConflictMeaning;
};

/** {@link useRecordedSubmission} が返すもの。 */
export type RecordedSubmission<TState> = Omit<SubmissionKey, "startNewSubmission"> & {
  /** 直前の送信の結果。止めた送信は、結果にならない。 */
  readonly state: TState;
  /** 送信する関数。 */
  readonly dispatch: (formData: FormData) => void;
  readonly isPending: boolean;
  /** 直前の送信の成立。成立していなければ null。 */
  readonly completion: SubmissionCompletion | null;
};

type Round<TState> = {
  readonly state: TState;
  readonly completion: SubmissionCompletion | null;
  /** いまのキーの操作が片付いていて、次を新しいキーで送るか。 */
  readonly isKeyUsed: boolean;
};

const KEY_USED: ReadonlySet<SubmissionStop> = new Set(["already-completed", "already-ended"]);

/**
 * 送る前に記録してから送信する。
 *
 * @remarks
 * `useActionState` と {@link useSubmissionKey} の代わりに使います。{@link SubmissionRecordProvider} の
 * 内側で呼びます。
 *
 * @typeParam TState - 操作の結果の型
 * @param options - Server Action の組と、最初の状態、競合の意味
 * @returns 送信の状態と、送信する関数、冪等キー
 */
export function useRecordedSubmission<TState extends ActionState<unknown>>({
  actions,
  initial,
  conflict,
}: RecordedSubmissionOptions<TState>): RecordedSubmission<TState> {
  const { premiseOf, markSending, halt, settle, complete, dismiss, releasedRefs, connect } =
    useRecordInternals();
  const [sentRef, setSentRef] = useState<string | null>(null);
  const [round, start, isPending] = useActionState(
    async (
      _previous: Round<TState>,
      { accepted, formData, isResend = false }: Submission,
    ): Promise<Round<TState>> => {
      const premise = premiseOf(accepted);
      const { context } = premise;
      /**
       * 成立を伴わない結果を、直前の送信の結果にする。
       *
       * @param state - 操作の結果
       * @param isKeyUsed - いまのキーの操作が片付いたか
       * @returns 直前の送信の結果
       */
      const answer = (state: TState, isKeyUsed = false): Round<TState> => ({
        state,
        completion: null,
        isKeyUsed,
      });
      /**
       * 止めたことを記録に伝え、最初の状態へ戻す。
       *
       * @param reply - 止めた返事
       * @returns 直前の送信の結果
       */
      const stopped = (reply: StoppedReply): Round<TState> => {
        halt(reply, { formData, premise });

        return { state: initial, completion: null, isKeyUsed: KEY_USED.has(reply.stop) };
      };

      markSending(true);
      const reserved = await actions.reserve(
        isResend ? { ...context, isResend } : context,
        formData,
      );
      if (reserved.status === "stopped") return stopped(reserved);
      if (reserved.status === "rejected") {
        dismiss();

        return answer(reserved.state);
      }

      const { attempt, ref } = reserved;
      let isCompleted = false;
      setSentRef(ref);
      knownCompletions.add(ref);
      sendingSubmissions.add(ref);
      try {
        const sent = await actions.send({ ...context, ref, attempt }, formData);
        if (sent.status === "stopped") return stopped(sent);
        if (sent.status === "failed") {
          settle(sent.view);

          return answer(sent.state, sent.settled === true);
        }

        isCompleted = true;

        return { ...answer(sent.state), completion: complete(ref, sent.proof) };
      } finally {
        sendingSubmissions.delete(ref);
        if (!isCompleted) knownCompletions.delete(ref);
      }
    },
    { state: initial, completion: null, isKeyUsed: false },
  );
  const { startNewSubmission, ...key } = useSubmissionKey(round.state, { conflict });
  const [seenRound, setSeenRound] = useState(round);
  const [seenRelease, setSeenRelease] = useState(releasedRefs);
  const [releasedRound, setReleasedRound] = useState<Round<TState> | null>(null);

  if (seenRound !== round) {
    setSeenRound(round);
    if (round.isKeyUsed) startNewSubmission();
  }

  if (seenRelease !== releasedRefs) {
    setSeenRelease(releasedRefs);
    if (sentRef !== null && releasedRefs?.includes(sentRef) === true) {
      setReleasedRound(round);
      startNewSubmission();
    }
  }

  const { outcomeOpen } = key;
  const startOnce = useSingleSubmission(start, isPending);
  const dispatch = useCallback(
    (formData: FormData) => startOnce({ formData, isResend: outcomeOpen }),
    [outcomeOpen, startOnce],
  );

  useLayoutEffect(() => connect(startOnce), [connect, startOnce]);

  return {
    ...key,
    state: releasedRound === round ? initial : round.state,
    dispatch,
    isPending,
    completion: round.completion,
  };
}
