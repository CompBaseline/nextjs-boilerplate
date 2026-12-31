import { STREAM_STOP_REASON, type StreamState } from "./connection";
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

/** 届いた物を画面へ渡すまでの進み。 */
type ReadingState = {
  /** 開始位置を持つ購読か。 */
  readonly isPositioned: boolean;
  /** 渡し終えた位置。開き直すときは、ここから始める。 */
  readonly cursor: StreamCursor | null;
  /** 新しい正本が描かれたことを、描いた印で見分けられるか。 */
  readonly isTraceable: boolean;
  readonly gap: Gap;
};

/** 画面と購読に起きたこと。 */
export type ReadingEvent<T> =
  /** 正本を描いた。 */
  | { readonly kind: "rendered"; readonly isTraceable: boolean }
  /** 購読を閉じたか、開かずにいる。 */
  | { readonly kind: "detached" }
  | { readonly kind: "changed"; readonly state: StreamState }
  /** 本人と分かった。ためた物はまだ渡していない。 */
  | { readonly kind: "confirming" }
  /** 本人と確かめた物を 1 つ渡す。 */
  | { readonly kind: "ready"; readonly held: Held<T> }
  /** 本人と分かった分を渡し終えた。 */
  | { readonly kind: "confirmed" }
  | { readonly kind: "resumed"; readonly cursor: StreamCursor };

/** 出来事を受けてすること。 */
export type ReadingAct<T> =
  | { readonly kind: "deliver"; readonly events: readonly T[] }
  /** 正本を取り直す。 */
  | { readonly kind: "retake" }
  /** 渡し終えた位置から、つなぎ直す。 */
  | { readonly kind: "rejoin"; readonly cursor: StreamCursor }
  /** 取り直しの求めを、本人と確かめるまでためる。 */
  | { readonly kind: "hold-resync" }
  /** いまの人を訊く。 */
  | { readonly kind: "ask" }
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
  return { isPositioned: cursor !== null, cursor, isTraceable, gap: "none" };
}

/**
 * 正本の取り直しを求める。
 *
 * @param state - いまの状態
 * @returns 求めた後の状態。届いたことを見分けられない購読では、求めた時点で埋まったものとする
 */
function requested(state: ReadingState): ReadingState {
  return { ...state, gap: state.isTraceable && !state.isPositioned ? "requested" : "none" };
}

/**
 * 重なった取り直しを、最後の 1 つにまとめる。
 *
 * @typeParam T - 画面へ渡す event の型
 * @param state - いまの状態
 * @param held - 確かめた物。届いた順
 * @returns 取り直しになる物を 1 つまでにした並び
 */
export function mergeRetakes<T>(state: ReadingState, held: readonly Held<T>[]): readonly Held<T>[] {
  /**
   * 正本を取り直すことになる物か。
   *
   * @param item - 確かめた物
   * @returns 取り直しの求めか、戻る位置の無い購読であふれた印なら true
   */
  const isRetake = (item: Held<T>) =>
    item.kind === "resync" || (item.kind === "overflow" && state.cursor === null);
  const last = held.findLastIndex(isRetake);

  return held.filter((item, index) => index === last || !isRetake(item));
}

/**
 * 確かめた物を 1 つ渡す。
 *
 * @param state - いまの状態
 * @param item - 確かめた物
 * @returns 渡した後の状態と、すること
 */
function release<T>(state: ReadingState, item: Held<T>): ReadingDecision<T> {
  if (item.kind === "events") {
    return {
      state: state.isPositioned ? { ...state, cursor: item.cursor } : state,
      acts: [{ kind: "deliver", events: item.events }],
    };
  }
  if (item.kind === "overflow" && state.cursor !== null) {
    return { state, acts: [{ kind: "rejoin", cursor: state.cursor }] };
  }

  return { state: requested(state), acts: [{ kind: "retake" }] };
}

/**
 * 購読の状態が変わったときに、訊くか、取り直しを求めるかを決める。
 *
 * @param state - いまの状態
 * @param next - 購読の新しい状態
 * @returns 次の状態と、すること
 */
function follow<T>(state: ReadingState, next: StreamState): ReadingDecision<T> {
  if (next.kind === "stopped") {
    return { state, acts: VIEWER_STOP_REASONS.has(next.reason) ? [{ kind: "ask" }] : [] };
  }
  if (next.kind !== "open") return { state, acts: [] };

  const isMissing = state.gap === "needed" || state.gap === "unanswered";
  if (state.isPositioned || !isMissing) return { state, acts: [{ kind: "recover" }] };

  return { state: { ...state, gap: "queued" }, acts: [{ kind: "hold-resync" }] };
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
      return { state: { ...state, gap: "needed" }, acts: [] };
    case "changed":
      return follow(state, event.state);
    case "confirming":
      return {
        state: { ...state, gap: state.gap === "requested" ? "unanswered" : state.gap },
        acts: [],
      };
    case "ready":
      return release(state, event.held);
    case "confirmed":
      return state.gap === "unanswered"
        ? { state: requested(state), acts: [{ kind: "retake" }] }
        : { state, acts: [] };
    case "resumed":
      return { state: { ...state, cursor: event.cursor }, acts: [] };
  }
}
