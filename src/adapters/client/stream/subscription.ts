import * as z from "zod/mini";
import { type $ZodType, safeParse } from "zod/v4/core";

import { findAppError } from "@/errors/app-error";
import { SCREEN_VIEWER_HEADER } from "@/model/viewer";

import { request } from "../http/request";
import { nextDelayMs } from "./backoff";
import {
  type ConnectionAct,
  type ConnectionEvent,
  decideConnection,
  isCurrentSource,
  type ResyncCause,
  type StreamConnection,
  type StreamState,
  startConnection,
} from "./connection";
import { STREAM_ORIGIN, type StreamCursor } from "./cursor";
import { parseControl, parseEnvelope } from "./envelope";
import { ADMIT_RESULT, createOrderingWindow } from "./ordering";

/**
 * 整列の窓を閉じるまでの時間。
 *
 * @remarks
 * 同時に届いたものの順序を直せるだけの長さで、待ちが体感できない範囲に収めます。長くすると
 * 到達順の乱れには強くなりますが、その分だけ新着の表示が遅れます。
 */
const WINDOW_MS = 250;

const START_TIMEOUT_MS = 30_000;
const START_TIMEOUT_MAX_MS = 120_000;

/** 接続 1 本に対して購読側が受け取る通知。 */
export type StreamSourceHandlers = {
  readonly onOpen: () => void;
  readonly onEvent: (data: string) => void;
  readonly onControl: (data: string) => void;
  readonly onError: () => void;
};

/** 開いている接続 1 本。 */
type StreamSource = {
  readonly close: () => void;
};

/**
 * 購読が外から受け取る道具。
 *
 * @remarks
 * 時刻・乱数・待機・接続・可視性を差し替えられる口です。既定はブラウザのものです（{@link openStream} の `deps`）。
 */
export type StreamDeps = {
  readonly requestConnection: (
    path: string,
    viewer: string,
    signal: AbortSignal,
  ) => Promise<StreamConnection>;
  readonly createSource: (
    url: string,
    handlers: StreamSourceHandlers,
    timeoutMs: number,
  ) => StreamSource;
  /**
   * 待機を 1 つ仕掛け、**取り消す手段を返す**。
   *
   * @remarks
   * 識別子ではなく閉包を返すのは、待機の識別子の型が実行場所で変わるためです（ブラウザは数値、
   * Node は object）。取り消し方を仕掛けた側が持てば、呼ぶ側はどちらの形も知らずに済みます。
   */
  readonly setTimer: (handler: () => void, delayMs: number) => () => void;
  readonly random: () => number;
  readonly now: () => number;
  /** 画面が見えていないか。見えていない間は張り直さない。 */
  readonly isHidden: () => boolean;
  /** 見えるようになったら呼ぶ登録。戻り値で解除する。 */
  readonly onVisible: (listener: () => void) => () => void;
};

/** {@link openStream} の指定。 */
export type OpenStreamOptions<T> = {
  /** 発券を中継する同一オリジンの口。 */
  readonly ticketPath: string;
  /** 画面を開いた人の値。いまの人と違えば、発券は断られる。 */
  readonly viewer: string;
  /**
   * 購読を始める位置。
   *
   * @remarks
   * **`null` は「発券が束ねた位置から」を意味します。** 正本が購読の位置を返さない口では、
   * 開始位置を組み立てる材料が画面側にありません。`0` を渡すと保持期間ぶんの再生が始まるため、
   * 位置を持たないことと先頭から読み直すことは別に表します。
   */
  readonly cursor: StreamCursor | null;
  /**
   * event の検証スキーマ。
   *
   * @remarks
   * 封筒の読み取りはこの層が持ち、**中身の形は呼び出し側が種別ごとに宣言します**。契約に無い
   * 種別はここで落ち、上へ流れません。
   */
  readonly schema: $ZodType<T>;
  /** 整列済みの event と、その最後の位置を上へ流す。 */
  readonly onEvents: (events: readonly T[], cursor: StreamCursor) => void;
  /** 購読の状態が変わった。 */
  readonly onState: (state: StreamState) => void;
  /**
   * 正本を取り直してほしい。
   *
   * @remarks
   * 理由が `required` なら、取り直した位置を {@link StreamSubscription.resume} へ渡すまで、購読は張り直しません。
   *
   * **{@link OpenStreamOptions.cursor} が `null` の購読は待ちません。** 取り直しても位置は
   * 返ってこないため、掴んでいた位置を捨てて発券が束ねた位置から自分で張り直します。
   */
  readonly onResync: (cause: ResyncCause) => void;
  /**
   * 発券や接続の開始に失敗し続け、受け取れていない分がある。
   *
   * @remarks
   * 知らせるだけで、張り直しは続け、正本の取り直しは求めません。
   * {@link OpenStreamOptions.cursor} が `null` の購読は、掴んでいた位置を捨てて張り直します。その間の
   * event は届かないことがあります。
   */
  readonly onRefused: () => void;
  readonly deps?: Partial<StreamDeps>;
};

/** 開いた購読。 */
export type StreamSubscription = {
  /** 正本を取り直した位置で購読を再開する。 */
  readonly resume: (cursor: StreamCursor) => void;
  /** 購読をやめる。以降は状態も event も流れない。 */
  readonly close: () => void;
};

/** 発券の中継が返す形。 */
const connectionPayload = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
});

/**
 * 同一オリジンの中継から発券を受け取る。生の ticket はこの URL の中にしか現れない。
 *
 * @param path - 発券を中継する同一オリジンの絶対パス
 * @param viewer - 画面を開いた人の値
 * @param signal - 購読を閉じるか、発券の期限を過ぎたときに打ち切る合図
 * @returns 接続先の URL と、この口で新しい接続を始められる期限
 */
async function requestConnection(
  path: string,
  viewer: string,
  signal: AbortSignal,
): Promise<StreamConnection> {
  const payload = await request(path, connectionPayload, {
    method: "POST",
    signal,
    headers: { [SCREEN_VIEWER_HEADER]: viewer },
  });

  return { url: payload.url, expiresAt: new Date(payload.expiresAt).getTime() };
}

/**
 * 届いた本文を、文字列として受け取れたときだけ渡す。
 *
 * @remarks
 * 名前を付けた event の listener には `Event` として届きます。本文を持たない event はそもそも
 * この stream に流れませんが、型の上では区別が付かないため、形で確かめてから渡します。
 *
 * @param event - 受け取った DOM イベント
 * @param receive - 文字列として読めたときに本文を渡す関数
 */
function forward(event: Event, receive: (data: string) => void): void {
  const data: unknown = event instanceof MessageEvent ? event.data : null;

  if (typeof data === "string") {
    receive(data);
  }
}

/**
 * ブラウザの `EventSource` で接続を開く。
 *
 * @remarks
 * **`EventSource` を組み立てる場所はここだけです。** 上位層が直接組み立てると、整列・重複排除・
 * 張り直しを持たない購読が画面ごとに生まれます。
 *
 * 組み込みの再接続は使いません。`error` で即座に閉じるのは、閉じずにいると組み込みの再接続と
 * 自前の張り直しが同じ URL へ二重に走るためです。
 *
 * @param url - 接続先の URL（開始位置を含む）
 * @param handlers - 受信した event を渡す先
 * @param timeoutMs - 接続が開くまで待つ時間（ミリ秒）
 * @returns 開いた接続 1 本。`close` で閉じる
 */
function createSource(
  url: string,
  handlers: StreamSourceHandlers,
  timeoutMs: number,
): StreamSource {
  const source = new EventSource(url);
  const deadline = globalThis.setTimeout(onOpenTimeout, timeoutMs);

  /** 接続が開くまでに期限を過ぎたら、接続を閉じてエラーを通知する。 */
  function onOpenTimeout(): void {
    close();
    handlers.onError();
  }

  /** 開くまでの待機を取り消し、接続を閉じる。 */
  function close(): void {
    globalThis.clearTimeout(deadline);
    source.close();
  }

  source.addEventListener("open", () => {
    globalThis.clearTimeout(deadline);
    handlers.onOpen();
  });
  source.addEventListener("message", (event) => {
    forward(event, handlers.onEvent);
  });
  source.addEventListener("control", (event) => {
    forward(event, handlers.onControl);
  });
  source.addEventListener("error", () => {
    close();
    handlers.onError();
  });

  return { close };
}

/**
 * 既定の道具。ブラウザの時計・乱数・可視性をそのまま使う。
 *
 * @returns {@link StreamDeps} の既定実装
 */
function browserDeps(): StreamDeps {
  return {
    requestConnection,
    createSource,
    setTimer: (handler, delayMs) => {
      const id = globalThis.setTimeout(handler, delayMs);

      return () => {
        globalThis.clearTimeout(id);
      };
    },
    random: Math.random,
    now: Date.now,
    isHidden: () => document.hidden,
    onVisible: (listener) => {
      /** 画面が見えるようになったときだけ `listener` を呼ぶ。 */
      const handle = (): void => {
        if (!document.hidden) {
          listener();
        }
      };

      document.addEventListener("visibilitychange", handle);

      return () => {
        document.removeEventListener("visibilitychange", handle);
      };
    },
  };
}

/**
 * 開始位置を載せた接続先を組む。
 *
 * @remarks
 * 位置がまだ無ければ何も載せません。送り手は発券のときに束ねた位置から配り始めます。
 *
 * @param url - 接続先の URL
 * @param cursor - 開始位置。`null` なら載せない
 * @returns 開始位置を載せた URL 文字列
 */
function withCursor(url: string, cursor: StreamCursor | null): string {
  if (cursor === null) {
    return url;
  }

  const target = new URL(url);

  target.searchParams.set("after", cursor);

  return target.toString();
}

/**
 * 購読を開く。
 *
 * @remarks
 * いつ張り直し、いつ打ち切るかは {@link decideConnection} が決めます。ここは、決まったことを順に
 * 行い、起きたことを返します。**どの event で画面の何を変えるかは持ちません** —— それは受け取った側の
 * 判断です。
 *
 * @typeParam T - 検証済みで上へ流す event の型
 * @param options - 購読の指定
 * @returns 開いた購読。{@link StreamSubscription.resume} と `close` を持つ
 */
export function openStream<T>(options: OpenStreamOptions<T>): StreamSubscription {
  const deps = { ...browserDeps(), ...options.deps };
  const window = createOrderingWindow(options.cursor ?? STREAM_ORIGIN);

  let state = startConnection(options.cursor !== null);
  let source: StreamSource | null = null;
  let cancelIssue: (() => void) | null = null;
  let cancelReconnect: (() => void) | null = null;
  let cancelFlush: (() => void) | null = null;
  let releaseVisibility: (() => void) | null = null;

  /**
   * 起きたことから次の状態を決め、することを順に行う。
   *
   * @param event - 起きたこと
   */
  function handle(event: ConnectionEvent): void {
    const decision = decideConnection(state, event);

    state = decision.state;
    for (const act of decision.acts) perform(act);
  }

  /**
   * 決まったことを 1 つ行う。
   *
   * @param act - すること
   */
  function perform(act: ConnectionAct): void {
    switch (act.kind) {
      case "notify":
        options.onState(act.state);
        break;
      case "ask-resync":
        options.onResync(act.cause);
        break;
      case "tell-refused":
        if (!state.isClosed) options.onRefused();
        break;
      case "start":
        void start();
        break;
      case "issue":
        void issue();
        break;
      case "announce":
        options.onState({ kind: "connecting" });
        handle({ kind: "announced", connection: act.connection });
        break;
      case "open":
        open(act);
        break;
      case "close-source":
        source?.close();
        source = null;
        break;
      case "reconnect-later":
        cancelReconnect = deps.setTimer(
          () => {
            cancelReconnect = null;
            handle({ kind: "waited", isPending: window.pending() });
          },
          nextDelayMs(act.attempt, deps.random, act.hintMs),
        );
        break;
      case "cancel-reconnect":
        cancelReconnect?.();
        cancelReconnect = null;
        break;
      case "start-when-visible":
        releaseVisibility ??= deps.onVisible(() => {
          releaseVisibility?.();
          releaseVisibility = null;
          void start();
        });
        break;
      case "flush-later":
        cancelFlush ??= deps.setTimer(() => {
          cancelFlush = null;

          try {
            flush();
          } finally {
            handle({ kind: "flushed" });
          }
        }, WINDOW_MS);
        break;
      case "rewind":
        window.resume(act.cursor);
        break;
      case "release":
        cancelIssue?.();
        cancelIssue = null;
        cancelFlush?.();
        cancelFlush = null;
        releaseVisibility?.();
        releaseVisibility = null;
        break;
    }
  }

  /** 整列の窓を閉じて、検証を通った event だけを呼び出し側へ渡す。 */
  function flush(): void {
    const drained = window.drain();

    if (drained.length > 0) handle({ kind: "drained" });

    const events = drained.flatMap((envelope) => {
      const parsed = safeParse(options.schema, envelope);

      return parsed.success ? [parsed.data] : [];
    });

    if (events.length > 0 && !state.isClosed) options.onEvents(events, window.cursor());
  }

  /**
   * 接続を開き、その番号を付けて通知を受ける。
   *
   * @param act - 開く接続
   */
  function open({ url, generation, isAnchored }: Extract<ConnectionAct, { kind: "open" }>): void {
    source = deps.createSource(
      withCursor(url, isAnchored ? window.cursor() : null),
      {
        onOpen: () => handle({ kind: "opened", generation }),
        onEvent: (data) => {
          const envelope = parseEnvelope(data);
          if (envelope === null || !isCurrentSource(state, generation)) return;

          const isLate = window.admit(envelope) === ADMIT_RESULT.late;
          handle({ kind: isLate ? "late" : "admitted", generation });
        },
        onControl: (data) => {
          const control = parseControl(data);
          if (control !== null) handle({ kind: "directed", generation, control });
        },
        onError: () => handle({ kind: "lost", generation }),
      },
      startTimeoutMs(),
    );
  }

  /**
   * 発券と接続の開始に使う待機時間を求める。
   *
   * @returns 現在の張り直し回数に応じた待機時間（ミリ秒）
   */
  function startTimeoutMs(): number {
    return Math.min(START_TIMEOUT_MS * 2 ** state.attempt, START_TIMEOUT_MAX_MS);
  }

  /** 発券を取りに行き、結果を返す。 */
  async function issue(): Promise<void> {
    if (state.isClosed) return;

    const controller = new AbortController();
    const deadline = globalThis.setTimeout(onTicketTimeout, startTimeoutMs());

    /** 発券の期限を過ぎたら、要求を打ち切ってタイムアウトを通知する。 */
    function onTicketTimeout(): void {
      cancel();
      handle({ kind: "ticket-timed-out" });
    }

    /** 発券の待機を終わらせ、要求を打ち切る。 */
    function cancel(): void {
      globalThis.clearTimeout(deadline);
      cancelIssue = null;
      controller.abort();
    }

    cancelIssue = cancel;
    let event: ConnectionEvent;

    try {
      const connection = await deps.requestConnection(
        options.ticketPath,
        options.viewer,
        controller.signal,
      );
      event = { kind: "issued", connection, isHidden: deps.isHidden() };
    } catch (error) {
      event = { kind: "refused", error: findAppError(error)?.kind };
    } finally {
      globalThis.clearTimeout(deadline);
    }

    if (controller.signal.aborted) return;

    cancelIssue = null;
    handle(event);
  }

  /** 購読を始める。接続を開けなかった例外は、呼んだ側へ投げずに promise の失敗にする。 */
  async function start(): Promise<void> {
    handle({ kind: "start", isHidden: deps.isHidden(), now: deps.now() });
  }

  void start();

  return {
    resume(cursor) {
      handle({ kind: "resumed", cursor });
      void start();
    },
    close() {
      handle({ kind: "closed" });
    },
  };
}
