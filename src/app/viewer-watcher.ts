import { flushSync } from "react-dom";

import { checkViewer } from "@/adapters/client/http/viewer-check";
import { readViewerPair } from "@/capabilities/use-viewer-pair";
import type {
  PersonalDrawing,
  PersonalViews,
  ViewerHearing,
  ViewerHearingHandle,
  ViewerQuestion,
  ViewerReply,
} from "@/model/viewer";

import {
  decideTurn,
  isSameQuestion,
  nextTurnAt,
  type RegionView,
  startTurns,
  type TurnEvent,
  type TurnState,
  type ViewerAsk,
} from "./viewer-turns";

/** cookie の変化を知らせないブラウザーで、組を読み直す間隔。 */
const COOKIE_REREAD_MS = 2000;

/** 送っている通信。同じ時に決まった、同じ問いの照会をまとめる。 */
type Check = {
  readonly question: ViewerQuestion;
  readonly askIds: number[];
  readonly controller: AbortController;
};

/**
 * ページが前に出ているかを読む。
 *
 * @returns 前に出ていれば true
 */
const isVisible = () => document.visibilityState === "visible";

/** 開いている画面の、人ごとの中身を見張る。 */
export class ViewerWatcher {
  readonly #onViews: (views: PersonalViews) => void;
  readonly #elements = new Map<string, Element>();
  readonly #hearings = new Map<ViewerHearing, string>();
  #state: TurnState | null = null;
  #published: PersonalViews = { views: new Map(), reasons: new Set() };
  #clock: { readonly now: number; readonly wall: number; readonly steady: number } | null = null;
  #checks: readonly Check[] = [];
  #unsent: readonly ViewerAsk[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isListening = false;

  /** @param onViews - 見え方が変わったときの知らせ */
  constructor(onViews: (views: PersonalViews) => void) {
    this.#onViews = onViews;
  }

  /**
   * 画面のきっかけを聞き始める。
   *
   * @returns 聞くのをやめ、送っている照会も打ち切る関数
   */
  listen(): () => void {
    const leaving = new AbortController();
    const { signal } = leaving;
    /**
     * きっかけを、出来事として受ける。
     *
     * @param target - きっかけの起きる所
     * @param type - きっかけの名前
     * @param toEvent - 出来事に直す関数。null なら受けない
     */
    const on = (target: EventTarget, type: string, toEvent: (event: Event) => TurnEvent | null) =>
      target.addEventListener(
        type,
        (event) => {
          const turn = toEvent(event);
          if (turn !== null) this.#dispatch(turn);
        },
        { signal },
      );

    if ("cookieStore" in window) on(window.cookieStore, "change", () => ({ kind: "checked" }));
    else this.#rereadWhileVisible(signal);
    on(document, "visibilitychange", () => ({ kind: isVisible() ? "came-front" : "went-back" }));
    on(window, "focus", () => ({ kind: "focused" }));
    window.addEventListener(
      "pagehide",
      () =>
        flushSync(() => {
          this.#dispatch({ kind: "page-left" });
          // 先に知らせた分がまだ描かれていなくても、ここで描き終えさせる。
          this.#onViews({ ...this.#published });
        }),
      { signal },
    );
    on(window, "pageshow", (event) =>
      event instanceof PageTransitionEvent && event.persisted ? { kind: "page-returned" } : null,
    );
    this.#isListening = true;
    this.#dispatch({ kind: "checked" });

    return () => {
      leaving.abort();
      this.#isListening = false;
      clearTimeout(this.#timer);
      for (const { controller } of this.#checks) controller.abort();
    };
  }

  /**
   * 画面が前に出ている間だけ、組を一定の間隔で読み直す。
   *
   * @param signal - 読み直すのをやめる合図
   */
  #rereadWhileVisible(signal: AbortSignal): void {
    let timer: ReturnType<typeof setInterval> | undefined;
    /** 画面が前に出ているかに合わせて、始めるか止める。 */
    const follow = () => {
      clearInterval(timer);
      if (!isVisible()) return;
      timer = setInterval(() => this.#dispatch({ kind: "checked" }), COOKIE_REREAD_MS);
    };

    document.addEventListener("visibilitychange", follow, { signal });
    window.addEventListener("pagehide", () => clearInterval(timer), { signal });
    window.addEventListener("pageshow", follow, { signal });
    signal.addEventListener("abort", () => clearInterval(timer));
    follow();
  }

  /**
   * 区画が画面に出たか、中身を取り直したことを受ける。
   *
   * @param id - 区画
   * @param drawing - 誰の、どの組のときの中身か
   * @param element - 区画の要素。画面から無くなったことを確かめるために持つ
   */
  arrive(id: string, drawing: PersonalDrawing, element: Element): void {
    this.#elements.set(id, element);
    this.#dispatch({ kind: "arrived", id, ...drawing });
  }

  /** 別の画面へ移ったことを受ける。残っている区画の分を訊く。 */
  move(): void {
    this.#dispatch({ kind: "moved" });
  }

  /**
   * 区画が画面から外れたことを受ける。すぐ付け直されることがあるので、忘れるのは後で決める。
   *
   * @param id - 区画
   */
  leave(id: string): void {
    this.#dispatch({ kind: "left", id });
  }

  /**
   * 区画をいま見せてよいかを決める。見せる直前に、毎回訊く。
   *
   * @remarks
   * 組と時刻を読み直し、見せると決めた答えがまだ使えるかを見ます。使えなければ、見えなくしたまま訊き直します。
   *
   * @param id - 区画
   * @returns 見せてよければ true。知らない区画も true
   */
  reveal(id: string): boolean {
    this.#dispatch({ kind: "revealing", id });

    return this.isShown(id);
  }

  /**
   * 区画がいま見えているかを、組を読み直してから答える。
   *
   * @param id - 区画
   * @returns 見せていれば true。知らない区画も true
   */
  isShown(id: string): boolean {
    const view = this.#viewOf(id);

    return view === undefined || view.kind === "shown";
  }

  /**
   * 区画を見ている人を確かめ終えているかを、組を読み直してから答える。
   *
   * @param id - 区画
   * @returns 見せているか、見せてよいと決めていれば true。知らない区画も true
   */
  isConfirmed(id: string): boolean {
    return this.isShown(id) || this.#viewOf(id)?.kind === "ready";
  }

  /**
   * 区画の照会の行方を聞く。
   *
   * @remarks
   * 訊くたびに組を読み直します。画面が裏にある間に訊いても照会は送らず、前に出たときの
   * 照会が、その分も確かめます。
   *
   * @param id - 区画
   * @param hearing - 聞く側
   * @returns 訊く口、印と時刻を読み直す口、聞くのをやめる口
   */
  hear(id: string, hearing: ViewerHearing): ViewerHearingHandle {
    this.#hearings.set(hearing, id);

    return {
      ask: () => this.#dispatch({ kind: "delivered" }),
      refuse: () => this.#dispatch({ kind: "refused" }),
      look: () => this.#dispatch({ kind: "checked" }),
      stop: () => {
        this.#hearings.delete(hearing);
      },
    };
  }

  /**
   * 組を読み直し、替わっていれば状態に当ててから、区画の見え方を読む。
   *
   * @param id - 区画
   * @returns 見え方。知らない区画なら undefined
   */
  #viewOf(id: string): RegionView | undefined {
    if (this.#state !== null && this.#state.pair !== readViewerPair()) {
      this.#dispatch({ kind: "checked" });
    }

    return this.#state?.regions.find((region) => region.id === id)?.view;
  }

  /**
   * 画面に戻らないまま文書から外れた区画を忘れる。
   *
   * @remarks
   * 出来事の途中では呼ばず、描き終えた後に呼びます。同じ描画で現れる写しが、元の見え方を引き継げるようにするためです。
   */
  #forgetRemoved(): void {
    for (const [id, element] of this.#elements) {
      if (element.isConnected) continue;
      const region = this.#state?.regions.find((placed) => placed.id === id);
      if (region?.isOnScreen !== false) continue;
      this.#elements.delete(id);
      this.#dispatch({ kind: "removed", id, unsentIds: this.#unsent.map((ask) => ask.id) });
    }
  }

  /**
   * 後戻りしない時刻を読む。端末が眠っていた間も進む。
   *
   * @returns 最初に読んだときからのミリ秒
   */
  #now(): number {
    const wall = Date.now();
    const steady = performance.now();
    const last = this.#clock ?? { now: 0, wall, steady };
    const now = last.now + Math.max(wall - last.wall, steady - last.steady, 0);
    this.#clock = { now, wall, steady };

    return now;
  }

  /**
   * 出来事を状態に当て、決まったことを行う。
   *
   * @param event - 起きたこと
   */
  #dispatch(event: TurnEvent): void {
    if (event.kind !== "removed") queueMicrotask(() => this.#forgetRemoved());
    const moment = { pair: readViewerPair(), now: this.#now() };
    const before = this.#state ?? startTurns(moment, isVisible());
    const { state, asks, confirmedId } = decideTurn(before, event, moment);
    this.#state = state;

    this.#stopUnneeded(state);
    this.#send(asks);
    this.#wait(state);
    this.#publish(state);
    this.#tell(before, state, asks, confirmedId);
  }

  /**
   * 照会の行方を、聞いている側へ知らせる。
   *
   * @param before - 前の状態
   * @param after - 次の状態
   * @param asks - 新しく送る照会
   * @param confirmedId - 本人だという答えに従った照会
   */
  #tell(
    before: TurnState,
    { regions, waiting }: TurnState,
    asks: readonly ViewerAsk[],
    confirmedId: number | null,
  ): void {
    const ended = before.waiting.filter((ask) => !waiting.includes(ask));
    // 知らせている間に始まった聞き手には、始まる前の行方を知らせない。
    const hearings = [...this.#hearings];

    for (const [hearing, regionId] of hearings) {
      const region = regions.find(({ id }) => id === regionId);
      if (region === undefined) continue;
      /**
       * 聞いている区画と同じ問いか。
       *
       * @param ask - 照会
       * @returns 同じ問いなら true
       */
      const isOwn = ({ question }: ViewerAsk) => isSameQuestion(question, region.question);

      for (const { id } of ended.filter(isOwn)) {
        if (id === confirmedId && region.view.kind !== "discarded") hearing.onConfirmed(id);
        else hearing.onDropped(id);
      }
      for (const { id } of asks.filter(isOwn)) hearing.onAsked(id);
    }
  }

  /**
   * もう待っていない通信を打ち切る。
   *
   * @param state - いまの状態
   */
  #stopUnneeded({ waiting }: TurnState): void {
    /**
     * 通信の答えを、まだ待っているか。
     *
     * @param check - 送っている通信
     * @returns 待っていれば true
     */
    const isNeeded = ({ askIds }: Check) =>
      askIds.some((id) => waiting.some((ask) => ask.id === id));
    for (const check of this.#checks) if (!isNeeded(check)) check.controller.abort();
    this.#checks = this.#checks.filter(isNeeded);
  }

  /**
   * 照会を、同じ時に決まった分とまとめて送る。
   *
   * @param asks - 送る照会
   */
  #send(asks: readonly ViewerAsk[]): void {
    if (asks.length === 0) return;
    if (this.#unsent.length === 0) queueMicrotask(() => this.#flush());
    this.#unsent = [...this.#unsent, ...asks];
  }

  /** ためた照会を、同じ問いごとに 1 つの通信にして送る。 */
  #flush(): void {
    const checks = new Map<string, Check>();
    for (const { id, question } of this.#unsent) {
      if (!this.#isWaiting(id)) continue;
      const key = JSON.stringify([question.viewer, question.viewedAs, question.attempt]);
      const check = checks.get(key) ?? { question, askIds: [], controller: new AbortController() };
      check.askIds.push(id);
      checks.set(key, check);
    }
    this.#unsent = [];
    this.#checks = [...this.#checks, ...checks.values()];

    for (const check of checks.values()) {
      void checkViewer(check.question, check.controller.signal).then((reply) =>
        this.#answer(check, reply),
      );
    }
  }

  /**
   * 通信の答えを、まとめた照会へ配る。
   *
   * @param check - 答えの届いた通信
   * @param reply - 訊いた結果と、それを使える間
   */
  #answer({ askIds }: Check, reply: ViewerReply): void {
    for (const askId of reply.answer === "failed" ? askIds : askIds.toReversed()) {
      if (this.#isWaiting(askId)) this.#dispatch({ kind: "answered", askId, ...reply });
    }
  }

  /**
   * 照会の答えを、まだ待っているか。
   *
   * @param askId - 照会
   * @returns 待っていれば true
   */
  #isWaiting(askId: number): boolean {
    return this.#state?.waiting.some(({ id }) => id === askId) === true;
  }

  /**
   * 次に時間を当て直す時を仕掛ける。
   *
   * @param state - いまの状態
   */
  #wait(state: TurnState): void {
    clearTimeout(this.#timer);
    const at = nextTurnAt(state);
    if (at === null || !this.#isListening) return;
    // 渡すのはこの場で書いた関数だけで、外から受け取った文字列は渡らない。
    this.#timer = setTimeout(() => this.#dispatch({ kind: "checked" }), at - state.now); // DevSkim: ignore DS172411
  }

  /**
   * 見え方が変わっていれば知らせる。答えがそろうまで、捨てた理由は前のままにする。捨てた区画が画面から無くなれば、待たずに理由を消す。
   *
   * @remarks
   * 見えている区画が増減しただけでは知らせません。最初の表示で根の状態が替わると、React が、まだ hydrate して
   * いない中身を、途中で区切らずに hydrate することがあるためです。
   *
   * @param state - いまの状態
   */
  #publish({ regions, waiting }: TurnState): void {
    const { views, reasons } = this.#published;
    const found = regions.flatMap(({ isOnScreen, view }) =>
      isOnScreen && view.kind === "discarded" ? [view.reason] : [],
    );
    const next = waiting.length === 0 || found.length === 0 ? new Set(found) : reasons;
    const unshown = regions.filter(({ view }) => view.kind !== "shown");
    const isSame =
      unshown.length === views.size &&
      unshown.every(({ id, view }) => views.get(id)?.kind === view.kind) &&
      next.size === reasons.size &&
      [...next].every((reason) => reasons.has(reason));
    if (isSame) return;

    this.#published = {
      views: new Map(unshown.map(({ id, view }) => [id, view])),
      reasons: next,
    };
    this.#onViews(this.#published);
  }
}
