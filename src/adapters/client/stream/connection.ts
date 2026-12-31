import { ErrorKind } from "@/errors/error-kind";

import { STREAM_ORIGIN, type StreamCursor } from "./cursor";
import { CONTROL_ACTION, type ControlEvent } from "./envelope";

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

/** 購読 1 つの、接続までの進み。 */
type ConnectionState = {
  /** 取り直した正本の位置から再開する購読か。違えば、取り直しを待たずに自分で張り直す。 */
  readonly isPositioned: boolean;
  /** 次の接続へ開始位置を渡すか。 */
  readonly isAnchored: boolean;
  /** 張り直しか、見えるまでの待ちを挟んだか。位置を渡せない接続では、その間の event が届かない。 */
  readonly isDelayed: boolean;
  readonly connection: StreamConnection | null;
  /** いまの接続の番号。捨てた接続から後で届いた通知を、これで見分ける。 */
  readonly generation: number;
  /** いまの接続が開いたか。 */
  readonly isOpened: boolean;
  /** いまの接続へ開始位置を渡したか。 */
  readonly isOpenedAnchored: boolean;
  /** 続けて張り直した回数。 */
  readonly attempt: number;
  /** 発券か接続が進行中か。進行中は、2 本目を始めない。 */
  readonly isStarting: boolean;
  readonly isAwaitingResync: boolean;
  readonly isHalted: boolean;
  readonly isClosed: boolean;
};

/** 購読に起きたこと。`generation` を持つものは、その番号の接続から届いた。 */
export type ConnectionEvent =
  | { readonly kind: "start"; readonly isHidden: boolean; readonly now: number }
  | { readonly kind: "issued"; readonly connection: StreamConnection }
  /** 発券が失敗した。`error` は、分類できなければ `undefined`。 */
  | { readonly kind: "refused"; readonly error: ErrorKind | undefined }
  /** 接続を開き終えた。開けなかったときも起きる。 */
  | { readonly kind: "started" }
  | { readonly kind: "opened"; readonly generation: number }
  /** 上へ流し終えた位置の event が届いた。 */
  | { readonly kind: "late"; readonly generation: number }
  /** event を整列の窓へ入れた。 */
  | { readonly kind: "admitted"; readonly generation: number }
  | { readonly kind: "directed"; readonly generation: number; readonly control: ControlEvent }
  | { readonly kind: "lost"; readonly generation: number }
  /** 整列の窓から 1 件以上を取り出した。 */
  | { readonly kind: "drained" }
  | { readonly kind: "resumed"; readonly cursor: StreamCursor }
  | { readonly kind: "closed" };

/** 出来事を受けて、購読がすること。 */
export type ConnectionAct =
  | { readonly kind: "notify"; readonly state: StreamState }
  | { readonly kind: "ask-resync" }
  | { readonly kind: "issue" }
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
const ASK_RESYNC: ConnectionAct = { kind: "ask-resync" };
const CLOSE_SOURCE: ConnectionAct = { kind: "close-source" };
const CANCEL_RECONNECT: ConnectionAct = { kind: "cancel-reconnect" };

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
    connection: null,
    generation: 0,
    isOpened: false,
    isOpenedAnchored: false,
    attempt: 0,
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
 * 購読を打ち切る。
 *
 * @param state - いまの状態
 * @param reason - 打ち切りの理由
 * @returns 打ち切った後の状態と、すること
 */
function halt(state: ConnectionState, reason: StreamStopReason): ConnectionDecision {
  return {
    state: { ...state, isHalted: true },
    acts: [CANCEL_RECONNECT, CLOSE_SOURCE, { kind: "notify", state: { kind: "stopped", reason } }],
  };
}

/**
 * 張り直しを 1 回予約する。つなぎにいけないときは何もしない。
 *
 * @param state - いまの状態
 * @param hintMs - サーバが示した目安。無ければ undefined
 * @returns 予約した後の状態と、すること
 */
function reconnectLater(state: ConnectionState, hintMs: number | undefined): ConnectionDecision {
  if (!mayConnect(state)) return { state, acts: [] };

  return {
    state: { ...state, isDelayed: true, attempt: state.attempt + 1 },
    acts: [RECONNECTING, { kind: "reconnect-later", attempt: state.attempt, hintMs }],
  };
}

/**
 * 正本の取り直しを求める。
 *
 * @param state - いまの状態
 * @returns 位置を持つ購読なら取り直しを待つ状態、持たなければ張り直しを予約した状態と、すること
 */
function askResync(state: ConnectionState): ConnectionDecision {
  if (state.isAwaitingResync) return { state, acts: [] };

  if (state.isPositioned) {
    return {
      state: { ...state, isAwaitingResync: true },
      acts: [CANCEL_RECONNECT, CLOSE_SOURCE, RECONNECTING, ASK_RESYNC],
    };
  }

  const later = reconnectLater({ ...state, isAnchored: false }, undefined);

  return {
    state: later.state,
    acts: [
      CANCEL_RECONNECT,
      CLOSE_SOURCE,
      { kind: "rewind", cursor: STREAM_ORIGIN },
      ...later.acts,
      ASK_RESYNC,
    ],
  };
}

/**
 * 接続を 1 本開く。前の接続は捨てる。
 *
 * @param state - いまの状態
 * @param connection - 使う口
 * @returns 番号を進めた状態と、すること
 */
function connect(state: ConnectionState, connection: StreamConnection): ConnectionDecision {
  const generation = state.generation + 1;

  return {
    state: {
      ...state,
      connection,
      generation,
      isOpened: false,
      isOpenedAnchored: state.isAnchored,
      isStarting: true,
    },
    acts: [
      CLOSE_SOURCE,
      CONNECTING,
      { kind: "open", url: connection.url, generation, isAnchored: state.isAnchored },
    ],
  };
}

/**
 * 購読を始める。期限の内側の口があれば使い、無ければ発券する。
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
  if (isHidden) {
    return { state: { ...state, isDelayed: true }, acts: [{ kind: "start-when-visible" }] };
  }
  if (state.connection !== null && state.connection.expiresAt > now) {
    return connect(state, state.connection);
  }

  return {
    state: { ...state, isStarting: true },
    acts: [CONNECTING, { kind: "issue" }],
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
    { ...state, connection: isExpired ? null : state.connection },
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
    case "issued": {
      const issued = { ...state, connection: event.connection, isStarting: false };

      return mayConnect(issued) ? connect(issued, event.connection) : { state: issued, acts: [] };
    }
    case "refused": {
      const refused = { ...state, connection: null, isStarting: false };
      const reason = event.error === undefined ? undefined : REFUSALS[event.error];

      return reason === undefined ? reconnectLater(refused, undefined) : halt(refused, reason);
    }
    case "started":
      return { state: { ...state, isStarting: false }, acts: [] };
    case "opened":
      return {
        state: { ...state, isOpened: true, isDelayed: false, attempt: 0 },
        acts: state.isDelayed && !state.isOpenedAnchored ? [OPEN, ASK_RESYNC] : [OPEN],
      };
    case "late":
      return askResync(state);
    case "admitted":
      return { state, acts: [{ kind: "flush-later" }] };
    case "directed":
      return follow(state, event.control);
    case "lost": {
      const later = reconnectLater(
        { ...state, connection: state.isOpened ? state.connection : null },
        undefined,
      );

      return { state: later.state, acts: [CLOSE_SOURCE, ...later.acts] };
    }
    case "drained":
      return { state: { ...state, isAnchored: true }, acts: [] };
    case "resumed":
      return {
        state: {
          ...state,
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
