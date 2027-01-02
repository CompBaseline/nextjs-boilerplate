import { unstable_rethrow } from "next/navigation";
import { startTransition } from "react";
import { flushSync } from "react-dom";

import { createAppError, findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import {
  type ActionState,
  actionStateFromError,
  failedActionState,
  idleActionState,
  isRefusedForViewer,
  isViewerRefusal,
} from "@/model/action-state";
import type { HeldDelivery, HeldReply } from "@/model/held-submission/held-form";
import {
  createHeldScreen,
  type HeldAction,
  type HeldEvent,
  type HeldPhase,
  type HeldScreen,
  type HeldSurroundings,
  type StoredHeld,
  stepHeldScreen,
  takesNew,
} from "@/model/held-submission/held-screen";
import { type HeldContent, type HeldValue, readHeld } from "@/model/held-submission/held-value";
import {
  type ConflictMeaning,
  newIdempotencyKey,
  settlesSubmission,
} from "@/model/idempotency-key";

import { heldLedger } from "./held-ledger";

const SEAL_TIMEOUT_MS = 5_000;
const OPEN_TIMEOUT_MS = 12_000;

const UNSTORABLE_MESSAGE =
  "ブラウザーに送信の控えを置けなかったため、送っていません。もう一度確かめてください。";
const EXPIRED_MESSAGE =
  "前の送信から時間がたったため、送っていません。内容を確かめて、もう一度送ってください。";
/** 送る前に中身が見えなくなり、送らなかったときの文言。 */
export const INTERRUPTED_MESSAGE = "送信していません。もう一度送信してください。";
const RESTORED_MESSAGE =
  "前の送信が届いたかを確かめられていません。同じ内容でもう一度送ると、結果を確かめられます。";

/** 預けた送信が指すもの。`person` は、画面を開いた人の照合値。 */
export type HeldSubject = {
  readonly operation: string;
  readonly target: string | null;
  readonly person: string;
};

/** 開ける頼みへの答え。 */
export type HeldOpening =
  | { readonly kind: "opened"; readonly key: string; readonly content: HeldContent }
  | { readonly kind: "settled" | "expired" | "withheld" };

/** 保存の仕組みから読んだ結果。`failed` は、仕組みそのものが使えないこと。 */
export type HeldStorageReading =
  { readonly kind: "read"; readonly value: string | null } | { readonly kind: "failed" };

/** 預けた送信が、画面の外とやり取りする口。 */
export type HeldPorts = {
  /** いまの、ログインの印の組を読む。 */
  readonly readPair: () => string;
  readonly readItem: (key: string) => HeldStorageReading;
  readonly writeItem: (key: string, value: string) => boolean;
  readonly removeItem: (key: string, expected: string) => boolean;
  readonly seal: (
    submission: HeldSubject & { readonly key: string; readonly content: HeldContent },
    signal: AbortSignal,
  ) => Promise<{ readonly key: string; readonly value: HeldValue }>;
  readonly open: (
    held: HeldSubject & { readonly heldKey: string; readonly value: HeldValue },
    signal: AbortSignal,
  ) => Promise<HeldOpening>;
};

/** 画面に入れる中身。`null` は、欄を空にすること。入れるたびに別の値になる。 */
export type HeldFill = { readonly content: HeldContent | null };

/** 画面が描く、預けた送信の様子。 */
export type HeldView<T, TField extends string> = {
  readonly phase: HeldPhase;
  readonly revision: number;
  /** 結果の定まらない送信が残っているか。 */
  readonly outcomeOpen: boolean;
  /** 直前の送信の結果。 */
  readonly state: ActionState<T, TField>;
  /** 欄に入れる中身。まだ何も指していなければ null。 */
  readonly fill: HeldFill | null;
  /** 前に送った物が成立していたと分かった回数。 */
  readonly earlierCompletions: number;
};

/** {@link createHeldDesk} の指定。 */
export type HeldDeskOptions<T, TField extends string> = {
  readonly subject: HeldSubject;
  /** この送信を預ける保存キー。 */
  readonly heldKey: string;
  readonly conflict: ConflictMeaning;
  readonly ports: HeldPorts;
  /** 画面の中身が、いま本人に見えているかを読む。 */
  readonly isShown: () => boolean;
  /**
   * 送信の成立を見せた後も、送った中身を画面に残すか。残した中身は、画面が隠れるか、読み直すときに捨てる。
   *
   * @defaultValue false
   */
  readonly keepsCompleted?: boolean;
  /** 封、開ける頼み、送信のどれかが、誰がログインしているかを理由に断られるたびに 1 度呼ぶ。呼ぶと中身が見えなくなるので、断られた結果を画面へ渡した後に呼ぶ。 */
  readonly recheckViewer: () => void;
  readonly onChange: (view: HeldView<T, TField>) => void;
};

/** 封をした送信を、サーバーへ送る操作。 */
export type HeldDeliver<T, TField extends string> = (
  delivery: HeldDelivery,
) => Promise<HeldReply<T, TField>>;

/** 送る操作の途中で呼ぶ合図。 */
export type HeldSendSignals = {
  /** 送信を受け付けた。その場で呼ぶ。 */
  readonly onAccepted?: () => void;
  /** この送信が成立したことを、いまの画面が出した。画面を離れていれば呼ばない。 */
  readonly onCompleted?: () => void;
};

/** 画面 1 つと、預けた送信のあいだを取り持つ物。 */
export type HeldDesk<T, TField extends string> = {
  readonly appear: () => Promise<void>;
  readonly leave: () => void;
  /** 画面の中身を見えなくしたことを知らせる。見えたら {@link HeldDesk.appear} を呼ぶ。 */
  readonly conceal: () => void;
  readonly changePair: () => Promise<void>;
  /** 掃除が消した保存キーを知らせる。 */
  readonly sweep: (key: string) => Promise<void>;
  /** 送る。`revision` は、押したボタンが描かれた時の番号。 */
  readonly send: (
    content: HeldContent,
    revision: number,
    deliver: HeldDeliver<T, TField>,
    signals?: HeldSendSignals,
  ) => Promise<void>;
  /** いま {@link HeldDesk.send} を呼んでも、ほかの送信を扱っていて捨てるかを答える。 */
  readonly ignoresSend: (revision: number) => boolean;
  readonly recheck: (revision: number) => Promise<void>;
  readonly revise: (revision: number) => Promise<void>;
};

type Settlement<T, TField extends string> = {
  readonly seal: string;
  readonly state: ActionState<T, TField>;
};

/**
 * 画面 1 つと、預けた送信のあいだを取り持つ物を作る。
 *
 * @remarks
 * 次に何をするかは `model/held-submission/held-screen.ts` が決め、ここはそれを並んだ順に行います。
 *
 * React から使うには {@link useHeldSubmission} を通します。
 *
 * @typeParam T - 成立したときに返る値
 * @typeParam TField - 誤りを返せる項目の名前
 * @returns 画面が呼ぶ操作の一式
 */
export function createHeldDesk<T, TField extends string>({
  subject,
  heldKey,
  conflict,
  ports,
  isShown,
  keepsCompleted = false,
  recheckViewer,
  onChange,
}: HeldDeskOptions<T, TField>): HeldDesk<T, TField> {
  let screen: HeldScreen = createHeldScreen("");
  let view: HeldView<T, TField> = {
    phase: screen.phase,
    revision: screen.revision,
    outcomeOpen: false,
    state: idleActionState(),
    fill: null,
    earlierCompletions: 0,
  };
  let presence: "not-yet" | "here" | "away" = "not-yet";
  let hasTurn = false;
  let content: HeldContent = [];
  let submissionKey = "";
  let sealed: HeldValue | null = null;
  let deliver: HeldDeliver<T, TField>;
  let requests = new AbortController();
  /** 答えを待っている封の頼み。待っていなければ null。 */
  let sealing: AbortController | null = null;
  let shownSeal: string | null = null;
  /** 出来事を受けた時に、画面が答えを待っていた封。違う封の成立は、いまの送信の結果でなく、前の送信の成立として知らせる。 */
  let awaitedSeal: string | null = null;
  let onCompleted: HeldSendSignals["onCompleted"];
  let hasTold = false;

  /**
   * 保存値を読み直す。
   *
   * @returns 控えの様子と、読んだままの値
   */
  function readStored(): { readonly held: StoredHeld; readonly text: string | null } {
    const reading = ports.readItem(heldKey);
    if (reading.kind === "failed") return { held: { kind: "unreadable" }, text: null };
    if (reading.value === null) return { held: { kind: "none" }, text: null };

    const held = readHeld(heldKey, reading.value);
    if (held.kind !== "readable") return { held: { kind: held.kind }, text: reading.value };

    const { seal, round } = held.value;

    return {
      held: { kind: knownKindOf(seal), seal, round },
      text: reading.value,
    };
  }

  /**
   * その封の控えを読む。
   *
   * @param seal - 封
   * @returns 控え。別の物に替わっていれば null
   */
  function readValue(seal: string): HeldValue | null {
    const { text } = readStored();
    const held = text === null ? null : readHeld(heldKey, text);

    return held?.kind === "readable" && held.value.seal === seal ? held.value : null;
  }

  /**
   * 保存値が狙った控えのままなら消す。
   *
   * @param isTarget - 狙った控えかを答える関数
   * @returns 残っていなければ true。消せなければ false
   */
  function removeStored(isTarget: (held: StoredHeld) => boolean): boolean {
    const { held, text } = readStored();
    if (held.kind === "unreadable") return false;

    return text === null || !isTarget(held) || ports.removeItem(heldKey, text);
  }

  /**
   * 画面に見せる様子の一部を替える。伝えるのは {@link dispatch} が行う。
   *
   * @param change - 替える項目
   */
  function show(change: Partial<HeldView<T, TField>>): void {
    view = { ...view, ...change };
  }

  /**
   * 出来事を渡し、行うことを行ってから、画面に様子を伝える。
   *
   * @remarks
   * 成立を知らせたら、その場で描かせます。知らせたと覚えたのに、描く前に画面を離れて見えないままになるのを防ぎます。
   *
   * @param event - 出来事
   * @param answer - 出来事のもとになった送信の答え
   * @param publish - 画面への伝え方。省くと、成立を知らせたときだけその場で描かせる
   * @returns 始めた通信が終わると解決する
   */
  function dispatch(
    event: HeldEvent,
    answer?: Settlement<T, TField>,
    publish?: (notify: () => void) => void,
  ): Promise<void> {
    const started: Promise<void>[] = [];
    const around = readSurroundings();
    const wasResting = screen.phase === "resting";
    const { fill } = view;
    hasTold = false;
    awaitedSeal = screen.phase === "sending" ? screen.seal : null;
    advance(event, around, started, answer);

    const { phase, revision, round } = screen;
    if (phase === "resting") requests.abort();
    show({
      phase,
      revision,
      outcomeOpen: phase === "restored" || (phase === "sending" && round > 1),
    });
    /** 画面に、いまの様子を伝える。 */
    const notify = () => onChange(view);
    if (!(wasResting && phase === "resting" && view.fill === fill)) {
      if (publish !== undefined) publish(notify);
      else if (hasTold) flushSync(notify);
      else notify();
    }

    return Promise.all(started).then(() => undefined);
  }

  /**
   * 画面の外の様子を読む。
   *
   * @remarks
   * 読む間に、この画面が隠れることがあります。いまの画面を使う前に読んでください。
   *
   * @returns 読んだ瞬間の様子
   */
  function readSurroundings(): HeldSurroundings {
    return {
      isShown: isShown(),
      pair: ports.readPair(),
      stored: readStored().held,
      slotFree: heldLedger.isTurnFree(heldKey),
    };
  }

  /**
   * 次の状態へ進め、行うことを順に行う。失敗したら残りをやめ、失敗を出来事として渡す。
   *
   * @param event - 出来事
   * @param around - 出来事を受けた瞬間の、画面の外の様子
   * @param started - 始めた通信を足す並び
   * @param answer - 出来事のもとになった送信の答え
   */
  function advance(
    event: HeldEvent,
    around: HeldSurroundings,
    started: Promise<void>[],
    answer?: Settlement<T, TField>,
  ): void {
    const [next, actions] = stepHeldScreen(screen, event, around);
    screen = next;

    for (const action of actions) {
      const failure = perform(action, started, answer);
      if (failure !== null) {
        advance(failure, readSurroundings(), started);

        return;
      }
    }
  }

  /**
   * 前に送った物が成立していたと、本人に知らせる。
   *
   * @param seal - 成立した送信の封
   */
  function tellCompleted(seal: string): void {
    heldLedger.tell(seal);
    hasTold = true;
    show({ earlierCompletions: view.earlierCompletions + 1 });
  }

  /**
   * 送信が成立したことを、本人に知らせる。押して待っていた送信なら、その答えを見せる。
   *
   * @param seal - 成立した送信の封
   * @param answer - 出来事のもとになった送信の答え
   */
  function showCompleted(seal: string, answer: Settlement<T, TField> | undefined): void {
    if (answer?.seal !== seal || awaitedSeal !== seal) {
      tellCompleted(seal);
      return;
    }

    heldLedger.tell(seal);
    hasTold = true;
    shownSeal = seal;
    show({ state: answer.state });
  }

  /** 送信を始める番を、この画面が取っていれば返す。 */
  function returnTurn(): void {
    if (hasTurn) heldLedger.returnTurn(heldKey);
    hasTurn = false;
  }

  /**
   * その封の控えに、何回目に送るかを書く。
   *
   * @param seal - 封
   * @param round - 同じ封を何回目に送るか
   * @returns 書けたら true。控えが別の物に替わっているか、書けなければ false
   */
  function writeRound(seal: string, round: number): boolean {
    const value = readValue(seal);

    return value !== null && ports.writeItem(heldKey, JSON.stringify({ ...value, round }));
  }

  /**
   * 行うことを 1 つ行う。
   *
   * @param action - 行うこと
   * @param started - 始めた通信を足す並び
   * @param answer - 出来事のもとになった送信の答え
   * @returns 保存に失敗したら、その出来事。ほかは null
   */
  function perform(
    action: HeldAction,
    started: Promise<void>[],
    answer: Settlement<T, TField> | undefined,
  ): HeldEvent | null {
    switch (action.type) {
      case "drop-notice":
        show({ earlierCompletions: 0 });
        return null;
      case "drop-content":
        content = [];
        submissionKey = "";
        show({ fill: { content: null }, state: idleActionState() });
        return null;
      case "remember-completed":
        heldLedger.settle(action.seal);
        return null;
      case "show-completed":
        showCompleted(action.seal, answer);
        return null;
      case "tell-completed":
        tellCompleted(action.seal);
        return null;
      case "show-content":
        show({
          fill: { content },
          state: failedActionState({ formError: RESTORED_MESSAGE }),
        });
        return null;
      case "show-refusal":
      case "show-unanswered":
      case "show-unsent":
        show({
          state: answer?.state ?? unstorableState(),
        });
        return null;
      case "show-interrupted":
        show({ state: failedActionState({ formError: INTERRUPTED_MESSAGE }) });
        return null;
      case "open-fields":
        show({ state: idleActionState() });
        return null;
      case "take-slot":
        hasTurn = true;
        heldLedger.takeTurn(heldKey);
        return null;
      case "return-slot":
        sealing?.abort();
        sealing = null;
        returnTurn();
        return null;
      case "request-seal":
        started.push(sealAndSend(action.revision));
        return null;
      case "request-open":
        started.push(requestOpen(action.revision, action.seal));
        return null;
      case "store":
        return sealed !== null && ports.writeItem(heldKey, JSON.stringify(sealed))
          ? null
          : { type: "write-failed" };
      case "update-round":
        return writeRound(action.seal, action.round) ? null : { type: "write-failed" };
      case "send":
        started.push(send(action.seal, action.round));
        return null;
      case "remove-completed":
        return removeStored(isOf(action.seal))
          ? null
          : { type: "remove-completed-failed", seal: action.seal };
      case "remove":
        return removeStored(isOf(action.seal)) ? null : { type: "remove-failed" };
      case "remove-broken":
        return removeStored((held) => held.kind === "broken")
          ? null
          : { type: "remove-broken-failed" };
    }
  }

  /**
   * 控えに書けず、送らなかったときに見せる結果を決める。
   *
   * @remarks
   * 前の送信の結果が分からないうちは、失敗を見せません。前の送信も届かなかったように読めるためです。
   *
   * @returns 見せる結果
   */
  function unstorableState(): ActionState<T, TField> {
    return view.outcomeOpen
      ? idleActionState()
      : failedActionState({ formError: UNSTORABLE_MESSAGE });
  }

  /**
   * 画面を離れるか、時間が過ぎたら打ち切る合図を作る。
   *
   * @param timeoutMs - 待つ時間（ミリ秒）
   * @returns 打ち切りの合図
   */
  function signalFor(timeoutMs: number): AbortSignal {
    return AbortSignal.any([requests.signal, AbortSignal.timeout(timeoutMs)]);
  }

  /**
   * 封を頼み、答えを出来事として渡し、そこから始まる送信が終わるまで待つ。やめた頼みの答えは渡さない。
   *
   * @param revision - 頼んだ時の画面の番号
   * @throws Next.js の画面遷移の合図
   */
  async function sealAndSend(revision: number): Promise<void> {
    const request = new AbortController();
    sealing = request;
    const [event, answer, isRefused] = await requestSeal(revision, request.signal);
    const isStopped = request.signal.aborted;
    if (!isStopped) sealing = null;
    const settled = isStopped ? undefined : dispatch(event, answer);
    if (isRefused) recheckViewer();
    await settled;
  }

  /**
   * 封を頼む。
   *
   * @param revision - 頼んだ時の画面の番号
   * @param stopped - 頼みをやめた合図
   * @returns 画面が受ける出来事、頼めなかったときに画面へ出す結果、誰がログインしているかを理由に断られたか
   */
  async function requestSeal(
    revision: number,
    stopped: AbortSignal,
  ): Promise<readonly [event: HeldEvent, answer?: Settlement<T, TField>, isRefused?: boolean]> {
    const key = newIdempotencyKey();
    submissionKey = key;

    try {
      const answer = await ports.seal(
        { ...subject, key, content },
        AbortSignal.any([stopped, signalFor(SEAL_TIMEOUT_MS)]),
      );
      if (answer.key !== heldKey) throw createAppError(ErrorKind.VIEWER_CHANGED);
      if (!stopped.aborted) sealed = answer.value;

      return [{ type: "sealed", revision, seal: answer.value.seal }];
    } catch (error) {
      return [
        { type: "seal-failed", revision },
        { seal: "", state: actionStateFromError(asUnavailable(error)) },
        isViewerRefusal(findAppError(error)?.kind),
      ];
    }
  }

  /**
   * 控えを開けてもらい、答えを出来事として渡す。
   *
   * @param revision - 頼んだ時の画面の番号
   * @param seal - 開ける控えの封
   */
  async function requestOpen(revision: number, seal: string): Promise<void> {
    const value = readValue(seal);
    let answer: HeldOpening = { kind: "withheld" };
    let isRefused = false;

    try {
      if (value !== null) {
        answer = await ports.open({ ...subject, heldKey, value }, signalFor(OPEN_TIMEOUT_MS));
      }
    } catch (error) {
      isRefused = isViewerRefusal(findAppError(error)?.kind);
      answer = { kind: "withheld" };
    }

    switch (answer.kind) {
      case "opened":
        if (revision === screen.revision) {
          content = answer.content;
          submissionKey = answer.key;
        }
        return dispatch({ type: "opened", revision });
      case "settled":
        return dispatch({ type: "found-completed", revision });
      case "expired":
        return dispatch({ type: "found-expired", revision });
      case "withheld": {
        const settled = dispatch({ type: "not-opened", revision });
        if (isRefused) recheckViewer();

        return settled;
      }
    }
  }

  /**
   * 封をした送信を送り、答えを出来事として渡す。
   *
   * @remarks
   * 同じ封の前の送信が答えを待っていれば、その後に送ります。前の送信が成立したと分かれば、送らずに成立として扱います。
   *
   * @param seal - 送る控えの封
   * @param round - 同じ封を何回目に送るか
   * @throws Next.js の画面遷移の合図。控えを片付けてから、そのまま伝える
   */
  async function send(seal: string, round: number): Promise<void> {
    const earlier = heldLedger.answerOf(seal);
    if (earlier !== null) return sendAfter(earlier, seal, round);

    const { pair } = screen;
    if (heldLedger.isSettled(seal)) {
      return dispatch({ type: "completed", seal, round, pair, isTold: heldLedger.isTold(seal) });
    }

    const delivery = { key: submissionKey, seal };
    /**
     * 待つのを終え、届いた答えを出来事として渡す。
     *
     * @param type - 答えの種類
     * @param state - 画面に出す結果
     * @param publish - 画面への伝え方。省くと、成立を知らせたときだけその場で描かせる
     */
    const answer = (
      type: "completed" | "refused" | "unanswered" | "expired-unsent",
      state: ActionState<T, TField>,
      publish?: (notify: () => void) => void,
    ): Promise<void> => {
      heldLedger.stopWaiting(seal);

      return dispatch(
        {
          type,
          seal,
          round,
          pair,
          isTold: heldLedger.isTold(seal),
          keepsContent: keepsCompleted,
        },
        { seal, state },
        publish,
      );
    };
    heldLedger.startWaiting(seal);

    let reply: HeldReply<T, TField>;
    try {
      reply = await deliver(delivery);
    } catch (error) {
      const isLeaving = isNavigation(error);
      await answer(
        "unanswered",
        actionStateFromError(asUnavailable(error)),
        isLeaving ? startTransition : undefined,
      );
      if (isLeaving) throw error;

      return;
    }

    switch (reply.status) {
      case "expired":
        return answer("expired-unsent", failedActionState({ formError: EXPIRED_MESSAGE }));
      case "success":
        await answer("completed", reply);
        if (shownSeal === seal) onCompleted?.();
        return;
      default: {
        const settled = answer(refuses(reply, conflict, round) ? "refused" : "unanswered", reply);
        if (isRefusedForViewer(reply)) recheckViewer();

        return settled;
      }
    }
  }

  /**
   * 同じ封の前の送信の答えを待ち、画面がまだ同じ回の送信を待っていれば送る。
   *
   * @param earlier - 前の送信の答え
   * @param seal - 送る控えの封
   * @param round - 同じ封を何回目に送るか
   * @throws 待った後の送信が投げた、Next.js の画面遷移の合図
   */
  async function sendAfter(earlier: Promise<void>, seal: string, round: number): Promise<void> {
    await earlier;
    const isCurrent = screen.phase === "sending" && screen.seal === seal && screen.round === round;
    if (isCurrent) await send(seal, round);
  }

  /**
   * 画面が見えたことを受ける。2 度目からは、離れたか隠した後のときだけ確かめ直す。
   *
   * @returns 確かめ終えると解決する
   */
  function appear(): Promise<void> {
    presence = "here";
    if (screen.phase !== "resting") return Promise.resolve();
    requests = new AbortController();

    return dispatch({ type: "appear" });
  }

  return {
    appear,
    leave: () => {
      presence = "away";
      void dispatch({ type: "leave" });
    },
    conceal: () => {
      void dispatch({ type: "conceal" });
    },
    changePair: async () => {
      if (presence !== "here" || ports.readPair() === screen.pair) return;

      void dispatch({ type: "conceal" });
      await appear();
    },
    sweep: async (key) => {
      if (key === heldKey) await dispatch({ type: "swept" });
    },
    send: async (next, revision, nextDeliver, signals = {}) => {
      const isBeforeAppearing = revision === 0;
      if (presence === "not-yet") void appear();
      if (isBeforeAppearing && !takesNew(screen)) return;
      if (takesNew(screen)) content = next;

      const isIdle = !isBusy(screen);
      if (isIdle) {
        deliver = nextDeliver;
        onCompleted = signals.onCompleted;
      }
      const sending = dispatch({
        type: "press-send",
        revision: isBeforeAppearing ? screen.revision : revision,
      });
      if (isIdle && isBusy(screen)) signals.onAccepted?.();

      await sending;
    },
    ignoresSend: (revision) =>
      isBusy(screen) || (screen.phase === "restored" && revision !== screen.revision),
    recheck: (revision) => {
      if (screen.phase === "unverifiable" && revision === screen.revision) {
        show({ state: idleActionState() });
      }

      return dispatch({ type: "press-recheck", revision });
    },
    revise: (revision) => dispatch({ type: "press-revise", revision }),
  };
}

/**
 * その封の控えかを答える関数を作る。
 *
 * @param seal - 封
 * @returns 控えを受け取って答える関数
 */
function isOf(seal: string): (held: StoredHeld) => boolean {
  return (held) => "seal" in held && held.seal === seal;
}

/**
 * 答えが、送信が成立しなかったと言い切っているかを決める。
 *
 * @remarks
 * 分類の無い失敗は、送る前に断ったものです。送り直しでは、前の送信の結果を教えないので、断りと数えません。
 *
 * @param state - 送信の答え
 * @param conflict - 送信先が 409 を何に充てているか
 * @param round - 同じ封を何回目に送ったか
 * @returns 成立しなかったと言い切れるなら true
 */
function refuses(state: ActionState<unknown>, conflict: ConflictMeaning, round: number): boolean {
  const isResent = round > 1;
  const isUnclassified = state.status === "error" && state.kind === undefined;

  return isUnclassified ? !isResent : settlesSubmission(state, conflict, isResent);
}

/**
 * 通信の失敗と打ち切りを、分類のある失敗にする。
 *
 * @param error - 投げられた物
 * @returns 分類のある失敗。ほかは渡された物のまま
 */
function asUnavailable(error: unknown): unknown {
  return error instanceof TypeError || error instanceof DOMException
    ? createAppError(ErrorKind.UNAVAILABLE, { cause: error })
    : error;
}

/**
 * 読めた控えの封について、このタブが知っていることを答える。
 *
 * @param seal - 封
 * @returns 控えの種類
 */
function knownKindOf(seal: string): "item" | "settled" | "told" {
  if (heldLedger.isTold(seal)) return "told";

  return heldLedger.isSettled(seal) ? "settled" : "item";
}

/**
 * 封か送信の答えを待っているかを答える。
 *
 * @returns 待っているなら true
 */
function isBusy({ phase }: HeldScreen): boolean {
  return phase === "sealing" || phase === "sending";
}

/**
 * Next.js が画面遷移のために投げた物かを答える。
 *
 * @param error - 投げられた物
 * @returns 画面遷移の合図なら true
 */
function isNavigation(error: unknown): boolean {
  try {
    unstable_rethrow(error);

    return false;
  } catch {
    return true;
  }
}
