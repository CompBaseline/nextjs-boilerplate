"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { $ZodType } from "zod/v4/core";

import type { ViewerGate } from "@/model/viewer";

import type { StreamCursor } from "./cursor";
import { createEventHold, type EventHold } from "./event-hold";
import {
  openStream,
  STREAM_STOP_REASON,
  type StreamState,
  type StreamSubscription,
} from "./subscription";

/** 購読を開く前の状態。接続はまだ始まっていない。 */
const INITIAL_STATE: StreamState = { kind: "connecting" };

/** 確かめるまでにためる event の数の上限。裏に置かれたままのタブで、際限なく増えないようにする。 */
const HELD_EVENTS_MAX = 200;

/** 画面を開いた人が、いまも見ているとは限らない打ち切りの理由。 */
const VIEWER_STOP_REASONS: ReadonlySet<string> = new Set([
  STREAM_STOP_REASON.unauthenticated,
  STREAM_STOP_REASON.permissionDenied,
  STREAM_STOP_REASON.viewerChanged,
]);

/** 確かめるまでためる物。 */
type Held<T> =
  | { readonly kind: "events"; readonly events: readonly T[]; readonly cursor: StreamCursor }
  | { readonly kind: "resync" }
  | { readonly kind: "overflow" };

/**
 * 抜けた分を正本で埋めるまでの進み。
 *
 * - `needed`: 抜けがある。つながったら、取り直しを求める
 * - `queued`: 求めを、本人と確かめるまでためている
 * - `requested`: 取り直しを求めた。新しい正本はまだ届いていない
 */
type Gap = "none" | "needed" | "queued" | "requested";

/**
 * 断られ続けて抜けた分の進み。
 *
 * - `refused`: 断られ続け、抜けがあり得る
 * - `retaking`: つながった後に、利用者が取り直しを求めた
 * - `running`: その取り直しが進んでいるか、切れている間に終わり、つながり直すのを待っている
 */
type Refusal = "none" | "refused" | "retaking" | "running";

const RESYNC = { kind: "resync" } as const;
const OVERFLOW = { kind: "overflow" } as const;

/**
 * タブが前に出たか、裏へ回ったことを購読する。
 *
 * @param onChange - 替わったときの通知
 * @returns 購読解除関数
 */
function watchFront(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);

  return () => document.removeEventListener("visibilitychange", onChange);
}

/**
 * タブが前に出ているかを読む。
 *
 * @returns 前に出ていれば true
 */
const isInFront = () => document.visibilityState === "visible";
/**
 * サーバーで描くときの値。前に出ているものとして描く。
 *
 * @returns 常に true
 */
const isInFrontOnServer = () => true;

/** {@link useStream} の指定。 */
export type UseStreamOptions<T> = {
  readonly ticketPath: string;
  /** 画面を開いた人の値。変わるときは、初期カーソルも取り直すよう、この hook を使う部品ごと作り直す。 */
  readonly viewer: string;
  /** 届いた物を渡す前に、画面を開いた本人がいまも見ているかを確かめる口。中身が見えるまで購読を始めない。 */
  readonly gate: ViewerGate;
  /**
   * 購読を始める位置。
   *
   * @remarks
   * **最初の描画でだけ読みます。** 以降に開き直すときの開始位置は、{@link UseStreamResult.resume}
   * で渡した位置（無ければこの値）です。描画のたびに読み直すと、同じ位置から張り直す購読が
   * 再描画のたびに生まれます。
   *
   * **`null` は「発券が束ねた位置から」です。** 正本が購読の位置を返さない口で使います。
   */
  readonly initialCursor: StreamCursor | null;
  readonly schema: $ZodType<T>;
  /**
   * 整列済みの event を受け取る。最新の関数がそのまま呼ばれる。
   *
   * @remarks
   * `isRetaking` は、同じ答えで {@link UseStreamOptions.onResync} も呼ぶかどうかです。届くたびに正本を
   * 取り直す画面は、true なら取り直しを任せます。
   */
  readonly onEvents: (events: readonly T[], isRetaking: boolean) => void;
  /**
   * 正本を取り直す。取り直した位置を {@link UseStreamResult.resume} へ渡す。
   *
   * @remarks
   * **{@link UseStreamOptions.initialCursor} が `null` の購読では渡す位置がありません。**
   * 取り直しを合図した購読は、そのまま発券が束ねた位置から張り直します。
   */
  readonly onResync: () => void;
  /** 画面が始めた正本の取り直しが、まだ終わっていないか。 */
  readonly isRetaking: boolean;
  /**
   * 購読する条件が揃っているか。揃うまで接続しない。
   *
   * @defaultValue `true`
   */
  readonly enabled?: boolean;
};

/** {@link useStream} が返すもの。 */
export type UseStreamResult = {
  /** 画面へ出す購読の状態。 */
  readonly state: StreamState;
  /**
   * 新しい発券でも断られ続け、受け取れていない分があるか。
   *
   * @remarks
   * 位置を持つ購読では、つながると false に戻ります。位置を持たない購読では、つながっても抜けた分は
   * 届かないので、つながった後に {@link UseStreamResult.retake} で求めた取り直しが終わるまで true のままです。
   * 切れている間に終わったときは、位置を引き継いでつながり直したら false に戻ります。
   * その間は、つながり直したことや、また見えたことだけを理由に、{@link UseStreamOptions.onResync} を呼びません。
   */
  readonly isRefused: boolean;
  /** {@link UseStreamResult.isRefused} の間に、利用者の操作で正本を取り直す。 */
  readonly retake: () => void;
  /** 正本を取り直した位置で購読を再開する。 */
  readonly resume: (cursor: StreamCursor) => void;
};

/**
 * 購読を component の寿命へ束ねる。
 *
 * @remarks
 * 購読そのものの組み立ては持ちません。画面を離れたら閉じ、受け取り手が描画のたびに変わっても
 * 張り直しません。
 *
 * **届いた物も取り直しの求めも、本人と確かめるまで渡しません。** 中身が見えない間とタブが裏にある
 * 間は、つないだままためます。両方が重なったら閉じ、また見えたときに開き直します。答えが得られない
 * まま残った分は、つながり直したときと回線が戻ったときにも訊きます。
 *
 * **ログインの理由で購読が打ち切られたときも、いまの人を訊きます。** 本人と分かっただけでは張り直しません。
 * ためきれなかった分があれば、それを埋めるために 1 度だけつなぎ直します。
 *
 * **event の畳み込みは呼び出し側が持ちます。** どの event で何がどう変わるかは画面の判断で、
 * 購読の側には現れません。
 *
 * @typeParam T - 検証済みで受け取る event の型
 * @returns 画面へ出す状態と、再開の口
 */
export function useStream<T>({
  ticketPath,
  viewer,
  gate,
  initialCursor,
  schema,
  onEvents,
  onResync,
  isRetaking,
  enabled = true,
}: UseStreamOptions<T>): UseStreamResult {
  const [state, setState] = useState<StreamState>(INITIAL_STATE);
  const cursor = useRef(initialCursor);
  const subscription = useRef<StreamSubscription | null>(null);
  const receivers = useRef({ onEvents, onResync });
  const hold = useRef<EventHold<Held<T>> | null>(null);
  const isPositioned = useRef(initialCursor !== null);
  const gap = useRef<Gap>("none");
  const isFront = useSyncExternalStore(watchFront, isInFront, isInFrontOnServer);
  const { hear, isShown, renderId } = gate;
  const isTraceable = useRef(renderId !== undefined);
  const [refusal, setRefusal] = useState<Refusal>("none");
  const isRefused = refusal !== "none";
  const isHeldBack = useRef(false);
  const isConnected = useRef(false);
  const [refusedViewer, setRefusedViewer] = useState(viewer);
  if (refusedViewer !== viewer) {
    setRefusedViewer(viewer);
    setRefusal("none");
  } else if (refusal === "retaking" && isRetaking) {
    setRefusal("running");
  } else if (refusal === "running" && !isRetaking && state.kind === "open") {
    setRefusal("none");
  }
  const [wasOpen, setWasOpen] = useState(false);
  const isOpen = isShown || (isFront && wasOpen);
  if (wasOpen !== isOpen) setWasOpen(isOpen);

  useEffect(() => {
    receivers.current = { onEvents, onResync };
    isHeldBack.current = isRefused;
  });

  useEffect(() => {
    isTraceable.current = renderId !== undefined;
    if (gap.current === "requested") gap.current = "none";
  }, [renderId]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    if (!isOpen) {
      gap.current = "needed";

      return;
    }

    let isOwed = false;
    /** 正本を取り直す。 */
    const retake = () => {
      const isTracked = isTraceable.current && !isPositioned.current && !isHeldBack.current;
      gap.current = isTracked ? "requested" : "none";
      receivers.current.onResync();
    };
    /**
     * 1 つの答えで確かめた物を渡す。新着は 1 度にまとめ、取り直しの求めがあれば、その後に 1 度だけ取り直す。
     * あふれた分は、位置があればそこからつなぎ直して受け直し、無ければ取り直しで埋める。
     *
     * @param ready - 確かめた物。届いた順
     */
    const deliver = (ready: readonly Held<T>[]) => {
      const events: T[] = [];
      for (const held of ready) {
        if (held.kind !== "events") continue;
        for (const event of held.events) events.push(event);
        if (isPositioned.current) cursor.current = held.cursor;
      }
      const isOverflown = ready.includes(OVERFLOW);
      const needsRetake = ready.includes(RESYNC) || (isOverflown && cursor.current === null);

      if (events.length > 0) receivers.current.onEvents(events, isOwed || needsRetake);
      if (needsRetake) retake();
      else if (isOverflown && cursor.current !== null) opened.resume(cursor.current);
    };
    const holding = createEventHold<Held<T>>(deliver, () => hearing.ask(), {
      max: HELD_EVENTS_MAX,
      sizeOf: (held) => (held.kind === "events" ? held.events.length : Number(held === OVERFLOW)),
      overflow: OVERFLOW,
    });
    const hearing = hear({
      ...holding,
      // 取り直しが途中で失われても抜けを残さないよう、届くまでは、本人と分かるたびに求め直す。
      onConfirmed: (askId) => {
        const wasRequested = gap.current === "requested";
        if (wasRequested) gap.current = "needed";
        isOwed = wasRequested;
        holding.onConfirmed(askId);
        isOwed = false;
        if (wasRequested && gap.current === "needed") retake();
      },
    });
    hold.current = holding;
    /** ログインの印と時刻を読み直し、期限を過ぎた照会を終えてから、残っている分を訊く。 */
    const recover = () => {
      hearing.look();
      holding.askUnlessWaiting();
    };
    /**
     * 届いた物をためる。読み直しから始まる照会が、この分も確かめるように、先にためる。
     *
     * @param arrived - 届いた物
     */
    const receive = (arrived: Held<T>) => {
      holding.push([arrived]);
      recover();
    };

    /** つながり直すまでの抜けを、取り直しで埋める。断られ続けた後なら、利用者が求めるまで取り直さない。 */
    const fillGap = () => {
      if (isHeldBack.current) {
        gap.current = "none";
        setRefusal("refused");
        recover();

        return;
      }

      receive(RESYNC);
    };

    const opened = openStream({
      ticketPath,
      viewer,
      cursor: cursor.current,
      schema,
      onEvents: (events, reached) => receive({ kind: "events", events, cursor: reached }),
      onState: (next) => {
        setState(next);
        if (next.kind === "stopped" && VIEWER_STOP_REASONS.has(next.reason)) hearing.refuse();
        isConnected.current = next.kind === "open";
        if (next.kind !== "open") return;
        if (isPositioned.current) setRefusal("none");
        if (isPositioned.current || gap.current !== "needed") {
          recover();

          return;
        }

        gap.current = "queued";
        fillGap();
      },
      onResync: (cause) => (cause === "reconnected" ? fillGap() : receive(RESYNC)),
      onRefused: () => {
        isHeldBack.current = true;
        gap.current = "none";
        setRefusal("refused");
      },
    });

    subscription.current = opened;
    window.addEventListener("online", recover);

    return () => {
      window.removeEventListener("online", recover);
      hearing.stop();
      opened.close();
      hold.current = null;
      subscription.current = null;
      isConnected.current = false;
      gap.current = "needed";
      // 閉じている間の抜けは、閉じる前に始めた取り直しでは埋まらない。
      setRefusal((current) => (current === "none" ? current : "refused"));
    };
  }, [ticketPath, viewer, schema, enabled, hear, isOpen]);

  const resume = useCallback((next: StreamCursor) => {
    cursor.current = next;
    hold.current?.clear();
    subscription.current?.resume(next);
  }, []);

  const retake = useCallback(() => {
    // つながる前に始めた取り直しは、つながるまでの抜けを埋めない。
    if (isConnected.current) {
      setRefusal((current) => (current === "refused" ? "retaking" : current));
    }
    receivers.current.onResync();
  }, []);

  return { state, isRefused, retake, resume };
}
