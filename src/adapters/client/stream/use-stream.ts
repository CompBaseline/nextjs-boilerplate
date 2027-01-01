"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { $ZodType } from "zod/v4/core";

import type { ViewerGate } from "@/model/viewer";

import type { StreamState } from "./connection";
import type { StreamCursor } from "./cursor";
import { createEventHold, type EventHold } from "./event-hold";
import {
  decideReading,
  decideRefusal,
  type Held,
  type ReadingAct,
  type ReadingEvent,
  type Refusal,
  startReading,
} from "./reading";
import { openStream, type StreamSubscription } from "./subscription";

/** 購読を開く前の状態。接続はまだ始まっていない。 */
const INITIAL_STATE: StreamState = { kind: "connecting" };

/** 確かめるまでにためる event の数の上限。裏に置かれたままのタブで、際限なく増えないようにする。 */
const HELD_EVENTS_MAX = 200;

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
  const { hear, isShown, renderId } = gate;
  const reading = useRef(startReading(initialCursor, renderId !== undefined));
  const subscription = useRef<StreamSubscription | null>(null);
  const receivers = useRef({ onEvents, onResync });
  const hold = useRef<EventHold<Held<T>> | null>(null);
  const [refusal, setRefusal] = useState<Refusal>("none");
  const isRefused = refusal !== "none";
  const [refusedViewer, setRefusedViewer] = useState(viewer);
  const turned = decideRefusal(refusal, {
    kind: "rendered",
    isRetaking,
    isOpen: state.kind === "open",
  });
  if (refusedViewer !== viewer) {
    setRefusedViewer(viewer);
    setRefusal("none");
  } else if (turned !== refusal) {
    setRefusal(turned);
  }
  const isFront = useSyncExternalStore(watchFront, isInFront, isInFrontOnServer);
  const [wasOpen, setWasOpen] = useState(false);
  const isOpen = isShown || (isFront && wasOpen);
  if (wasOpen !== isOpen) setWasOpen(isOpen);

  /**
   * 起きたことから次の状態を決める。
   *
   * @param event - 起きたこと
   * @returns 順にすること
   */
  const decide = useCallback((event: ReadingEvent<T>): readonly ReadingAct<T>[] => {
    const decision = decideReading(reading.current, event);
    reading.current = decision.state;

    return decision.acts;
  }, []);

  useEffect(() => {
    receivers.current = { onEvents, onResync };
    decide({ kind: "held-back", isHeldBack: isRefused });
  });

  useEffect(() => {
    decide({ kind: "rendered", isTraceable: renderId !== undefined });
  }, [decide, renderId]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    if (!isOpen) {
      decide({ kind: "detached" });

      return;
    }

    /**
     * 起きたことから決まったことを、順に行う。
     *
     * @param event - 起きたこと
     */
    const handle = (event: ReadingEvent<T>) => {
      for (const act of decide(event)) perform(act);
    };
    /**
     * 決まったことを 1 つ行う。
     *
     * @param act - すること
     */
    const perform = (act: ReadingAct<T>) => {
      switch (act.kind) {
        case "deliver":
          receivers.current.onEvents(act.events, act.isRetaking);
          break;
        case "retake":
          receivers.current.onResync();
          break;
        case "rejoin":
          opened.resume(act.cursor);
          break;
        case "hold-resync":
          receive(RESYNC);
          break;
        case "refuse":
          hearing.refuse();
          break;
        case "turn-refusal":
          setRefusal((current) => decideRefusal(current, act.event));
          break;
        case "recover":
          recover();
          break;
      }
    };
    const holding = createEventHold<Held<T>>(
      (held) => {
        handle({ kind: "ready", held });
        handle({ kind: "delivered", held });
      },
      () => hearing.ask(),
      {
        max: HELD_EVENTS_MAX,
        sizeOf: (held) => (held.kind === "events" ? held.events.length : Number(held === OVERFLOW)),
        overflow: OVERFLOW,
      },
    );
    const hearing = hear({
      ...holding,
      onConfirmed: (askId) => {
        handle({ kind: "confirming" });
        holding.onConfirmed(askId);
        handle({ kind: "confirmed" });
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

    const opened = openStream({
      ticketPath,
      viewer,
      cursor: reading.current.cursor,
      schema,
      onEvents: (events, reached) => receive({ kind: "events", events, cursor: reached }),
      onState: (next) => {
        setState(next);
        handle({ kind: "changed", state: next });
      },
      onResync: (cause) => handle({ kind: "missed", cause }),
      onRefused: () => handle({ kind: "refused" }),
    });

    subscription.current = opened;
    window.addEventListener("online", recover);

    return () => {
      window.removeEventListener("online", recover);
      hearing.stop();
      opened.close();
      hold.current = null;
      subscription.current = null;
      decide({ kind: "detached" });
      // 閉じている間の抜けは、閉じる前に始めた取り直しでは埋まらない。
      setRefusal((current) => decideRefusal(current, { kind: "detached" }));
    };
  }, [ticketPath, viewer, schema, enabled, hear, isOpen, decide]);

  const resume = useCallback(
    (next: StreamCursor) => {
      decide({ kind: "resumed", cursor: next });
      hold.current?.clear();
      subscription.current?.resume(next);
    },
    [decide],
  );

  const retake = useCallback(() => {
    // つながる前に始めた取り直しは、つながるまでの抜けを埋めない。
    const { isConnected } = reading.current;
    setRefusal((current) => decideRefusal(current, { kind: "asked", isConnected }));
    receivers.current.onResync();
  }, []);

  return { state, isRefused, retake, resume };
}
