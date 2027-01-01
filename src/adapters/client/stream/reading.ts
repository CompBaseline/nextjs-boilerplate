import { type ResyncCause, STREAM_STOP_REASON, type StreamState } from "./connection";
import type { StreamCursor } from "./cursor";

/** 画面を開いた人が、いまも見ているとは限らない打ち切りの理由。 */
const VIEWER_STOP_REASONS: ReadonlySet<string> = new Set([
  STREAM_STOP_REASON.unauthenticated,
  STREAM_STOP_REASON.permissionDenied,
  STREAM_STOP_REASON.viewerChanged,
]);

/** 本人と確かめるまでためる物。`overflow` は、ためきれずに捨てた所の印。 */
export type Held<T> =
  | { readonly kind: "events"; readonly events: readonly T[]; readonly cursor: StreamCursor }
  | { readonly kind: "resync" }
  | { readonly kind: "overflow" };

/**
 * 抜けた分を正本で埋めるまでの進み。
 *
 * - `needed`: 抜けがある。つながったら、取り直しを求める
 * - `queued`: 求めを、本人と確かめるまでためている
 * - `requested`: 取り直しを求めた。新しい正本はまだ届いていない
 * - `unanswered`: 求めた正本が届かないうちに、また本人と分かった
 */
type Gap = "none" | "needed" | "queued" | "requested" | "unanswered";

/**
 * 断られ続けて抜けた分の進み。
 *
 * - `refused`: 断られ続け、抜けがあり得る
 * - `retaking`: つながった後に、利用者が取り直しを求めた
 * - `running`: その取り直しが進んでいるか、切れている間に終わり、つながり直すのを待っている
 */
export type Refusal = "none" | "refused" | "retaking" | "running";

/** {@link Refusal} を進める出来事。 */
type RefusalEvent =
  /** 描いた。 */
  | { readonly kind: "rendered"; readonly isRetaking: boolean; readonly isOpen: boolean }
  /** 断られ続け、抜けがあり得ると分かった。 */
  | { readonly kind: "refused" }
  /** 位置を引き継いでつながった。 */
  | { readonly kind: "caught-up" }
  /** 利用者が取り直しを求めた。 */
  | { readonly kind: "asked"; readonly isConnected: boolean }
  /** 購読を閉じた。 */
  | { readonly kind: "detached" };

/** 届いた物を画面へ渡すまでの進み。 */
type ReadingState = {
  /** 開始位置を持つ購読か。 */
  readonly isPositioned: boolean;
  /** 渡し終えた位置。開き直すときは、ここから始める。 */
  readonly cursor: StreamCursor | null;
  /** 新しい正本が描かれたことを、描いた印で見分けられるか。 */
  readonly isTraceable: boolean;
  readonly gap: Gap;
  /** 断られ続けたので、利用者が求めるまで、抜けた分を取り直さずにいるか。 */
  readonly isHeldBack: boolean;
  /** いまつながっているか。 */
  readonly isConnected: boolean;
};

/** 画面と購読に起きたこと。 */
export type ReadingEvent<T> =
  /** 断られ続けた分が残っているかを、描いた。 */
  | { readonly kind: "held-back"; readonly isHeldBack: boolean }
  /** 正本を描いた。 */
  | { readonly kind: "rendered"; readonly isTraceable: boolean }
  /** 購読を閉じたか、開かずにいる。 */
  | { readonly kind: "detached" }
  | { readonly kind: "changed"; readonly state: StreamState }
  | { readonly kind: "missed"; readonly cause: ResyncCause }
  /** 断られ続けていると知らされた。 */
  | { readonly kind: "refused" }
  /** 本人と分かった。ためた物はまだ渡していない。 */
  | { readonly kind: "confirming" }
  /** 1 つの答えで、本人と確かめた物。届いた順。 */
  | { readonly kind: "ready"; readonly held: readonly Held<T>[] }
  /** その中の event を渡し終えた。 */
  | { readonly kind: "delivered"; readonly held: readonly Held<T>[] }
  /** 本人と分かった分を渡し終えた。 */
  | { readonly kind: "confirmed" }
  | { readonly kind: "resumed"; readonly cursor: StreamCursor };

/** 出来事を受けてすること。 */
export type ReadingAct<T> =
  /** event を渡す。`isRetaking` は、同じ答えで正本も取り直すか。 */
  | { readonly kind: "deliver"; readonly events: readonly T[]; readonly isRetaking: boolean }
  /** 正本を取り直す。 */
  | { readonly kind: "retake" }
  /** 渡し終えた位置から、つなぎ直す。 */
  | { readonly kind: "rejoin"; readonly cursor: StreamCursor }
  /** 取り直しの求めを、本人と確かめるまでためる。 */
  | { readonly kind: "hold-resync" }
  /** ログインの理由で断られた。 */
  | { readonly kind: "refuse" }
  | { readonly kind: "turn-refusal"; readonly event: RefusalEvent }
  /** 残っている分があれば、訊き直す。 */
  | { readonly kind: "recover" };

/** 出来事の後の状態と、順にすること。 */
type ReadingDecision<T> = {
  readonly state: ReadingState;
  readonly acts: readonly ReadingAct<T>[];
};

/**
 * 何も渡していないときの状態を作る。
 *
 * @param cursor - 購読を始める位置。持たなければ null
 * @param isTraceable - 描いた印があるか
 * @returns 初めの状態
 */
export function startReading(cursor: StreamCursor | null, isTraceable: boolean): ReadingState {
  return {
    isPositioned: cursor !== null,
    cursor,
    isTraceable,
    gap: "none",
    isHeldBack: false,
    isConnected: false,
  };
}

/**
 * 正本の取り直しを求める。
 *
 * @param state - いまの状態
 * @returns 求めた後の状態。届いたことを見分けられない購読と、断られ続けた後では、求めた時点で埋まったものとする
 */
function requested(state: ReadingState): ReadingState {
  const isTracked = state.isTraceable && !state.isPositioned && !state.isHeldBack;

  return { ...state, gap: isTracked ? "requested" : "none" };
}

/**
 * 確かめた物を受けて、正本を取り直すか。
 *
 * @param state - いまの状態
 * @param held - 確かめた物
 * @returns 取り直しの求めがあるか、あふれた分を受け直す位置が無ければ true
 */
function needsRetake<T>(state: ReadingState, held: readonly Held<T>[]): boolean {
  return held.some(
    ({ kind }) => kind === "resync" || (kind === "overflow" && state.cursor === null),
  );
}

/**
 * 確かめた物のうち、新着を 1 度にまとめて渡す。
 *
 * @param state - いまの状態
 * @param held - 確かめた物。届いた順
 * @returns 渡した位置を覚えた状態と、すること
 */
function deliver<T>(state: ReadingState, held: readonly Held<T>[]): ReadingDecision<T> {
  const arrived = held.flatMap((item) => (item.kind === "events" ? [item] : []));
  const events = arrived.flatMap((item) => item.events);
  const cursor = (state.isPositioned ? arrived.at(-1)?.cursor : undefined) ?? state.cursor;
  const isRetaking = state.gap === "unanswered" || needsRetake(state, held);

  return {
    state: { ...state, cursor },
    acts: events.length > 0 ? [{ kind: "deliver", events, isRetaking }] : [],
  };
}

/**
 * 新着を渡し終えた後に、残った抜けを埋める。両方に当たるときは、つなぎ直さずに取り直す。
 *
 * @param state - いまの状態
 * @param held - 確かめた物。届いた順
 * @returns 取り直しを求めた状態か、いまのままの状態と、すること
 */
function fillAfter<T>(state: ReadingState, held: readonly Held<T>[]): ReadingDecision<T> {
  if (needsRetake(state, held)) return { state: requested(state), acts: [{ kind: "retake" }] };

  return {
    state,
    acts:
      state.cursor !== null && held.some(({ kind }) => kind === "overflow")
        ? [{ kind: "rejoin", cursor: state.cursor }]
        : [],
  };
}

/**
 * つながり直すまでの抜けを、取り直しで埋める。断られ続けた後なら、利用者が求めるまで取り直さない。
 *
 * @param state - いまの状態
 * @returns 次の状態と、すること
 */
function fillGap<T>(state: ReadingState): ReadingDecision<T> {
  return state.isHeldBack
    ? {
        state: { ...state, gap: "none" },
        acts: [{ kind: "turn-refusal", event: { kind: "refused" } }, { kind: "recover" }],
      }
    : { state, acts: [{ kind: "hold-resync" }] };
}

/**
 * 購読の状態が変わったときに、訊くか、取り直しを求めるかを決める。
 *
 * @param state - いまの状態
 * @param next - 購読の新しい状態
 * @returns 次の状態と、すること
 */
function follow<T>(state: ReadingState, next: StreamState): ReadingDecision<T> {
  const followed = { ...state, isConnected: next.kind === "open" };

  if (next.kind === "stopped") {
    return {
      state: followed,
      acts: VIEWER_STOP_REASONS.has(next.reason) ? [{ kind: "refuse" }] : [],
    };
  }
  if (next.kind !== "open") return { state: followed, acts: [] };
  if (state.isPositioned) {
    return {
      state: followed,
      acts: [{ kind: "turn-refusal", event: { kind: "caught-up" } }, { kind: "recover" }],
    };
  }

  return state.gap === "needed" || state.gap === "unanswered"
    ? fillGap({ ...followed, gap: "queued" })
    : { state: followed, acts: [{ kind: "recover" }] };
}

/**
 * 断られ続けて抜けた分の、次の進みを決める。
 *
 * @param refusal - いまの進み
 * @param event - 起きたこと
 * @returns 次の進み
 */
export function decideRefusal(refusal: Refusal, event: RefusalEvent): Refusal {
  switch (event.kind) {
    case "rendered":
      if (refusal === "retaking" && event.isRetaking) return "running";

      return refusal === "running" && !event.isRetaking && event.isOpen ? "none" : refusal;
    case "refused":
      return "refused";
    case "caught-up":
      return "none";
    case "asked":
      return refusal === "refused" && event.isConnected ? "retaking" : refusal;
    case "detached":
      return refusal === "none" ? refusal : "refused";
  }
}

/**
 * 画面と購読に起きたことから、次の状態と、することを決める。
 *
 * @remarks
 * 取り直しが途中で失われても抜けを残さないよう、新しい正本が描かれるまでは、本人と分かるたびに
 * 求め直します。
 *
 * @typeParam T - 画面へ渡す event の型
 * @param state - 前の状態
 * @param event - 起きたこと
 * @returns 次の状態と、順にすること
 */
export function decideReading<T>(state: ReadingState, event: ReadingEvent<T>): ReadingDecision<T> {
  switch (event.kind) {
    case "held-back":
      return { state: { ...state, isHeldBack: event.isHeldBack }, acts: [] };
    case "rendered":
      return {
        state: {
          ...state,
          isTraceable: event.isTraceable,
          gap: state.gap === "requested" ? "none" : state.gap,
        },
        acts: [],
      };
    case "detached":
      return { state: { ...state, gap: "needed", isConnected: false }, acts: [] };
    case "changed":
      return follow(state, event.state);
    case "missed":
      return event.cause === "reconnected"
        ? fillGap(state)
        : { state, acts: [{ kind: "hold-resync" }] };
    case "refused":
      return {
        state: { ...state, gap: "none", isHeldBack: true },
        acts: [{ kind: "turn-refusal", event: { kind: "refused" } }],
      };
    case "confirming":
      return {
        state: { ...state, gap: state.gap === "requested" ? "unanswered" : state.gap },
        acts: [],
      };
    case "ready":
      return deliver(state, event.held);
    case "delivered":
      return fillAfter(state, event.held);
    case "confirmed":
      return state.gap === "unanswered"
        ? { state: requested(state), acts: [{ kind: "retake" }] }
        : { state, acts: [] };
    case "resumed":
      return { state: { ...state, cursor: event.cursor }, acts: [] };
  }
}
