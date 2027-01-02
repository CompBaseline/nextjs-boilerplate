import { ErrorKind } from "@/errors/error-kind";

import { STREAM_ORIGIN, type StreamCursor } from "./cursor";
import { CONTROL_ACTION, type ControlEvent } from "./envelope";

/** 接続を始められないまま失敗が続いていると知らせる回数。 */
const REFUSALS_MAX = 3;

/** 購読が今どうなっているか。 */
export type StreamState =
  | { readonly kind: "connecting" }
  | { readonly kind: "open" }
  | { readonly kind: "reconnecting" }
  | { readonly kind: "stopped"; readonly reason: StreamStopReason };

/** 自動で張り直さずに購読を打ち切った理由。 */
export const STREAM_STOP_REASON = {
  /** session が切れた。入り直しが要る。 */
  unauthenticated: "unauthenticated",
  /** 権限を失った。 */
  permissionDenied: "permission-denied",
  /** 画面を開いた人が変わった。開き直しが要る。 */
  viewerChanged: "viewer-changed",
  /** 購読する対象がまだ無い。 */
  absent: "absent",
  /** サーバが打ち切りを指示した。 */
  server: "server",
} as const;

/** {@link StreamState} が持つ打ち切りの理由。 */
type StreamStopReason = (typeof STREAM_STOP_REASON)[keyof typeof STREAM_STOP_REASON];

/** 発券が返した、購読を開くための口。 */
export type StreamConnection = {
  readonly url: string;
  /** この口で新しい接続を始められる期限（epoch ミリ秒）。 */
  readonly expiresAt: number;
};

/** 手元に持つ発券。 */
type Ticket = {
  readonly connection: StreamConnection;
  /** この発券で、もう接続を始めたか。 */
  readonly isUsed: boolean;
};

/**
 * 正本の取り直しを求める理由。
 *
 * - `required`: サーバーが指示したか、窓を越えて遅れた event があった
 * - `reconnected`: 位置を渡せない接続が、間を置いてつながった。その間の event は届かない
 */
export type ResyncCause = "required" | "reconnected";

/** 購読 1 つの、接続までの進み。 */
type ConnectionState = {
  /** 取り直した正本の位置から再開する購読か。違えば、取り直しを待たずに自分で張り直す。 */
  readonly isPositioned: boolean;
  /** 次の接続へ開始位置を渡すか。 */
  readonly isAnchored: boolean;
  /** 張り直しか、見えるまでの待ちを挟んだか。位置を渡せない接続では、その間の event が届かない。 */
  readonly isDelayed: boolean;
  readonly ticket: Ticket | null;
  /** いまの接続の番号。閉じるたびに進め、捨てた接続から後で届いた通知を見分ける。 */
  readonly generation: number;
  /** いまの接続が開いたか。 */
  readonly isOpened: boolean;
  /** いまの接続へ開始位置を渡したか。 */
  readonly isOpenedAnchored: boolean;
  /** いまの接続が、その発券で始めた最初の接続か。 */
  readonly isFirstUse: boolean;
  /** 前回開いてから、発券が期限切れになったか、新規発券で開く前に落ちた回数。 */
  readonly refusals: number;
  /** 続けて張り直した回数。 */
  readonly attempt: number;
  /** 張り直しの待ち時間は明けたが、窓が閉じるのを待っているか。 */
  readonly isReconnectDue: boolean;
  /** 発券を待っているか、接続を開くところか。その間は、2 本目を始めない。 */
  readonly isStarting: boolean;
  readonly isAwaitingResync: boolean;
  readonly isHalted: boolean;
  readonly isClosed: boolean;
};

/** 購読に起きたこと。`generation` を持つものは、その番号の接続から届いた。 */
export type ConnectionEvent =
  | { readonly kind: "start"; readonly isHidden: boolean; readonly now: number }
  | {
      readonly kind: "issued";
      readonly connection: StreamConnection;
      readonly isHidden: boolean;
    }
  /** 発券が失敗した。`error` は、分類できなければ `undefined`。 */
  | { readonly kind: "refused"; readonly error: ErrorKind | undefined }
  | { readonly kind: "ticket-timed-out" }
  /** つなぐことを知らせ終えた。 */
  | { readonly kind: "announced"; readonly connection: StreamConnection }
  | { readonly kind: "opened"; readonly generation: number }
  /** 上へ流し終えた位置の event が届いた。 */
  | { readonly kind: "late"; readonly generation: number }
  /** event を整列の窓へ入れた。 */
  | { readonly kind: "admitted"; readonly generation: number }
  | { readonly kind: "directed"; readonly generation: number; readonly control: ControlEvent }
  | { readonly kind: "lost"; readonly generation: number }
  /** 整列の窓から 1 件以上を取り出した。 */
  | { readonly kind: "drained" }
  /** 張り直しの待ち時間が明けた。`isPending` は、整列の窓に event が残っているか。 */
  | { readonly kind: "waited"; readonly isPending: boolean }
  /** 整列の窓を閉じ、中の物を渡し終えた。 */
  | { readonly kind: "flushed" }
  | { readonly kind: "resumed"; readonly cursor: StreamCursor }
  | { readonly kind: "closed" };

/** 出来事を受けて、購読がすること。 */
export type ConnectionAct =
  | { readonly kind: "notify"; readonly state: StreamState }
  | { readonly kind: "ask-resync"; readonly cause: ResyncCause }
  /** 断られ続けていることを知らせる。 */
  | { readonly kind: "tell-refused" }
  | { readonly kind: "start" }
  | { readonly kind: "issue" }
  /** つなぐことを知らせ終えたら、`announced` を返す。 */
  | { readonly kind: "announce"; readonly connection: StreamConnection }
  | {
      readonly kind: "open";
      readonly url: string;
      readonly generation: number;
      readonly isAnchored: boolean;
    }
  | { readonly kind: "close-source" }
  /** 張り直しを 1 回予約する。`hintMs` は、サーバが示した目安。 */
  | {
      readonly kind: "reconnect-later";
      readonly attempt: number;
      readonly hintMs: number | undefined;
    }
  | { readonly kind: "cancel-reconnect" }
  | { readonly kind: "start-when-visible" }
  | { readonly kind: "flush-later" }
  /** 整列の窓を捨て、この位置から仕切り直す。 */
  | { readonly kind: "rewind"; readonly cursor: StreamCursor }
  /** 残っている予約と登録をすべて捨てる。 */
  | { readonly kind: "release" };

/** 出来事の後の状態と、順にすること。 */
type ConnectionDecision = {
  readonly state: ConnectionState;
  readonly acts: readonly ConnectionAct[];
};

const CONNECTING: ConnectionAct = { kind: "notify", state: { kind: "connecting" } };
const RECONNECTING: ConnectionAct = { kind: "notify", state: { kind: "reconnecting" } };
const OPEN: ConnectionAct = { kind: "notify", state: { kind: "open" } };
const CLOSE_SOURCE: ConnectionAct = { kind: "close-source" };
const CANCEL_RECONNECT: ConnectionAct = { kind: "cancel-reconnect" };
const REWIND_TO_ORIGIN: ConnectionAct = { kind: "rewind", cursor: STREAM_ORIGIN };
const START: ConnectionAct = { kind: "start" };
const TELL_REFUSED: ConnectionAct = { kind: "tell-refused" };

const REFUSALS: Partial<Record<ErrorKind, StreamStopReason>> = {
  [ErrorKind.UNAUTHENTICATED]: STREAM_STOP_REASON.unauthenticated,
  [ErrorKind.PERMISSION_DENIED]: STREAM_STOP_REASON.permissionDenied,
  [ErrorKind.VIEWER_CHANGED]: STREAM_STOP_REASON.viewerChanged,
  [ErrorKind.NOT_FOUND]: STREAM_STOP_REASON.absent,
};

/**
 * 何も始めていない購読の状態を作る。
 *
 * @param isPositioned - 開始位置を持つ購読か
 * @returns 初めの状態
 */
export function startConnection(isPositioned: boolean): ConnectionState {
  return {
    isPositioned,
    isAnchored: isPositioned,
    isDelayed: false,
    ticket: null,
    generation: 0,
    isOpened: false,
    isOpenedAnchored: false,
    isFirstUse: false,
    refusals: 0,
    attempt: 0,
    isReconnectDue: false,
    isStarting: false,
    isAwaitingResync: false,
    isHalted: false,
    isClosed: false,
  };
}

/**
 * その番号の接続から届いたものを、受け取ってよいか。
 *
 * @param state - いまの状態
 * @param generation - 届いた接続の番号
 * @returns いまの接続で、購読が閉じられていなければ true
 */
export function isCurrentSource(state: ConnectionState, generation: number): boolean {
  return state.generation === generation && !state.isClosed;
}

/**
 * つなぎにいってよいか。
 *
 * @param state - いまの状態
 * @returns 打ち切っておらず、正本の取り直しも待っていなければ true
 */
function mayConnect(state: ConnectionState): boolean {
  return !state.isHalted && !state.isAwaitingResync;
}

/**
 * いまの接続を捨てる。
 *
 * @param state - いまの状態
 * @returns 接続の番号を進めた状態
 */
function closeSource(state: ConnectionState): ConnectionState {
  return { ...state, generation: state.generation + 1 };
}

/**
 * いまの接続と、張り直しの待ちを捨てる。
 *
 * @param state - いまの状態
 * @returns 接続の番号を進め、窓が閉じるのを待つのもやめた状態
 */
function dropSource(state: ConnectionState): ConnectionState {
  return { ...closeSource(state), isReconnectDue: false };
}

/**
 * 掴んでいた位置を捨てる。
 *
 * @param state - いまの状態
 * @returns 次の接続を、新しい発券が束ねた位置から始める状態
 */
function forgetPosition(state: ConnectionState): ConnectionState {
  return { ...state, ticket: null, isAnchored: false };
}

/**
 * 購読を打ち切る。
 *
 * @param state - いまの状態
 * @param reason - 打ち切りの理由
 * @returns 打ち切った後の状態と、すること
 */
function halt(state: ConnectionState, reason: StreamStopReason): ConnectionDecision {
  return {
    state: { ...dropSource(state), isHalted: true },
    acts: [CANCEL_RECONNECT, CLOSE_SOURCE, { kind: "notify", state: { kind: "stopped", reason } }],
  };
}

/**
 * 張り直しを 1 回予約する。
 *
 * @param state - いまの状態
 * @param hintMs - サーバが示した目安。無ければ undefined
 * @returns 予約した後の状態と、すること。つなぎにいけないなら何もしない
 */
function reconnectLater(state: ConnectionState, hintMs: number | undefined): ConnectionDecision {
  if (!mayConnect(state)) return { state, acts: [] };

  return {
    state: { ...state, isDelayed: true, attempt: state.attempt + 1 },
    acts: [{ kind: "reconnect-later", attempt: state.attempt, hintMs }, RECONNECTING],
  };
}

/**
 * 正本の取り直しを求める。
 *
 * @param state - いまの状態
 * @returns 位置を持つ購読なら取り直しを待つ状態、持たなければ張り直しを予約した状態と、すること
 */
function askResync(state: ConnectionState): ConnectionDecision {
  const dropped = dropSource(state);
  const ask: ConnectionAct = { kind: "ask-resync", cause: "required" };

  if (state.isPositioned) {
    return {
      state: { ...dropped, isAwaitingResync: true },
      acts: [CANCEL_RECONNECT, CLOSE_SOURCE, RECONNECTING, ask],
    };
  }

  const later = reconnectLater(forgetPosition(dropped), undefined);

  return {
    state: later.state,
    acts: [CANCEL_RECONNECT, CLOSE_SOURCE, REWIND_TO_ORIGIN, ...later.acts, ask],
  };
}

/**
 * 接続を始める。前の接続は捨てる。
 *
 * @param state - いまの状態
 * @param ticket - 使う発券
 * @returns 発券を使った状態と、すること
 */
function connect(state: ConnectionState, ticket: Ticket): ConnectionDecision {
  return {
    state: {
      ...closeSource(state),
      ticket: { ...ticket, isUsed: true },
      isFirstUse: !ticket.isUsed,
      isStarting: true,
    },
    acts: [CLOSE_SOURCE, { kind: "announce", connection: ticket.connection }],
  };
}

/**
 * 画面が見えるまで、始めるのを待つ。
 *
 * @param state - いまの状態
 * @returns 待つ状態と、すること
 */
function waitForVisible(state: ConnectionState): ConnectionDecision {
  return { state: { ...state, isDelayed: true }, acts: [{ kind: "start-when-visible" }] };
}

/**
 * 購読を始める。期限の内側の発券があれば使い、無ければ発券する。
 *
 * @param state - いまの状態
 * @param event - 始めるときに読んだ、画面が見えていないかと時刻
 * @returns 始めた後の状態と、すること
 */
function start(
  state: ConnectionState,
  { isHidden, now }: Extract<ConnectionEvent, { kind: "start" }>,
): ConnectionDecision {
  if (!mayConnect(state) || state.isStarting) return { state, acts: [] };
  if (isHidden) return waitForVisible(state);
  if (state.ticket !== null && state.ticket.connection.expiresAt > now) {
    return connect(state, state.ticket);
  }

  return {
    state: { ...state, isStarting: true },
    acts: [CONNECTING, { kind: "issue" }],
  };
}

/**
 * 届いた発券を持ち、つなぐ。画面が隠れていれば、使わずに見えるのを待つ。打ち切ったか、取り直しを待っていれば、持つだけにする。
 *
 * @param state - いまの状態
 * @param event - 届いた発券と、画面が見えていないか
 * @returns 発券を持った状態と、すること
 */
function receiveTicket(
  state: ConnectionState,
  { connection, isHidden }: Extract<ConnectionEvent, { kind: "issued" }>,
): ConnectionDecision {
  const ticket: Ticket = { connection, isUsed: false };
  const issued = { ...state, ticket, isStarting: false };
  if (!mayConnect(issued)) return { state: issued, acts: [] };

  return isHidden ? waitForVisible(issued) : connect(issued, ticket);
}

/**
 * 接続が落ちた後の張り直しを予約する。
 *
 * @remarks
 * 開く前に落ちた発券は捨てます。失敗の数え方は同じ層の README を参照してください。
 *
 * @param state - いまの状態
 * @returns 予約した後の状態と、すること
 */
function lose(state: ConnectionState): ConnectionDecision {
  const closed = closeSource(state);

  if (state.isOpened) {
    const later = reconnectLater(closed, undefined);

    return { state: later.state, acts: [CLOSE_SOURCE, ...later.acts] };
  }

  const later = failedStart(closed, state.isFirstUse);

  return { state: later.state, acts: [CLOSE_SOURCE, ...later.acts] };
}

/**
 * 発券か接続開始に失敗した購読の張り直しを予約する。
 *
 * @param state - いまの状態
 * @param countsAsRefusal - 今回の失敗を利用者への案内の判定に含めるか
 * @returns 張り直しを予約した状態と、すること
 */
function failedStart(state: ConnectionState, countsAsRefusal: boolean): ConnectionDecision {
  const refusals = state.refusals + Number(countsAsRefusal);
  const isRefused = countsAsRefusal && refusals >= REFUSALS_MAX;
  const isForgotten = isRefused && !state.isPositioned;
  const unused = { ...state, ticket: null, isStarting: false, refusals };
  const later = reconnectLater(isForgotten ? forgetPosition(unused) : unused, undefined);

  return {
    state: later.state,
    acts: [
      ...(isForgotten ? [REWIND_TO_ORIGIN] : []),
      ...later.acts,
      ...(isRefused ? [TELL_REFUSED] : []),
    ],
  };
}

/**
 * サーバの制御指示に従う。
 *
 * @param state - いまの状態
 * @param control - 読めた制御指示
 * @returns 従った後の状態と、すること
 */
function follow(state: ConnectionState, control: ControlEvent): ConnectionDecision {
  if (control.action === CONTROL_ACTION.stop) return halt(state, STREAM_STOP_REASON.server);
  if (control.action === CONTROL_ACTION.resync) return askResync(state);

  const isExpired = control.action === CONTROL_ACTION.reauthenticate;
  const later = reconnectLater(
    { ...closeSource(state), ticket: isExpired ? null : state.ticket },
    control.retryAfterMs,
  );

  return { state: later.state, acts: [CLOSE_SOURCE, ...later.acts] };
}

/**
 * 購読に起きたことから、次の状態と、することを決める。
 *
 * @remarks
 * 接続の失敗は理由を持ちません。開く前に落ちた接続は発券からやり直し、発券が返す分類で、
 * 打ち切るか張り直すかを決めます。
 *
 * 知らせは、予約の後、接続を開く前に置きます。知らせた先がその場で再開しても、二重につなぎません。
 *
 * @param state - 前の状態
 * @param event - 起きたこと
 * @returns 次の状態と、順にすること
 */
export function decideConnection(
  state: ConnectionState,
  event: ConnectionEvent,
): ConnectionDecision {
  if (state.isClosed) return { state, acts: [] };
  if ("generation" in event && !isCurrentSource(state, event.generation)) {
    return { state, acts: [] };
  }

  switch (event.kind) {
    case "start":
      return start(state, event);
    case "issued":
      return receiveTicket(state, event);
    case "refused": {
      const refused = { ...state, ticket: null, isStarting: false };
      const reason = event.error === undefined ? undefined : REFUSALS[event.error];

      return reason === undefined ? reconnectLater(refused, undefined) : halt(refused, reason);
    }
    case "ticket-timed-out":
      return failedStart(state, true);
    case "announced":
      return {
        state: {
          ...state,
          isStarting: false,
          isOpened: false,
          isOpenedAnchored: state.isAnchored,
        },
        acts: [
          {
            kind: "open",
            url: event.connection.url,
            generation: state.generation,
            isAnchored: state.isAnchored,
          },
        ],
      };
    case "opened":
      return {
        state: { ...state, isOpened: true, isDelayed: false, attempt: 0, refusals: 0 },
        acts:
          state.isDelayed && !state.isOpenedAnchored
            ? [OPEN, { kind: "ask-resync", cause: "reconnected" }]
            : [OPEN],
      };
    case "late":
      return askResync(state);
    case "admitted":
      return { state, acts: [{ kind: "flush-later" }] };
    case "directed":
      return follow(state, event.control);
    case "lost":
      return lose(state);
    case "drained":
      return { state: { ...state, isAnchored: true }, acts: [] };
    case "waited":
      return event.isPending
        ? { state: { ...state, isReconnectDue: true }, acts: [] }
        : { state, acts: [START] };
    case "flushed":
      return state.isReconnectDue
        ? { state: { ...state, isReconnectDue: false }, acts: [START] }
        : { state, acts: [] };
    case "resumed":
      return {
        state: {
          ...dropSource(state),
          isAnchored: true,
          attempt: 0,
          isAwaitingResync: false,
          isHalted: false,
        },
        acts: [CANCEL_RECONNECT, CLOSE_SOURCE, { kind: "rewind", cursor: event.cursor }],
      };
    case "closed":
      return {
        state: { ...state, isClosed: true },
        acts: [CANCEL_RECONNECT, { kind: "release" }, CLOSE_SOURCE],
      };
  }
}
