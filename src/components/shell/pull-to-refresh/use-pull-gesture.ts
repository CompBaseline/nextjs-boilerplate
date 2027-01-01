"use client";

import { useEffect, useRef, useState } from "react";

import {
  MAX_DISTANCE,
  PULL_STATE,
  type PullState,
  RESISTANCE,
  TRIGGER_DISTANCE,
} from "./pull-to-refresh.definition";

/** 主ポインターが粗い入力デバイスかを調べるメディアクエリ。 */
const COARSE_POINTER = "(pointer: coarse)";

/** 引っ張りの観測結果。 */
export type PullGesture = {
  /** この環境で引っ張り操作を受け付けるか。**サーバでは常に false**。 */
  readonly enabled: boolean;
  /** いまの段階。取り直し中かどうかは呼び出し元が持つ。 */
  readonly state: PullState;
  /** 引かれている量（px）。目印の移動量に使う。 */
  readonly distance: number;
};

/**
 * 画面のどこかに modal が開いているか。
 *
 * @remarks
 * **modal は 2 通りに名乗ります。** 面そのものが `aria-modal` を立てるか、背面を `aria-hidden` /
 * `inert` で閉じるかです。どちらも ARIA の語彙であって特定の overlay ライブラリの印ではありません。
 * **片方だけを見ると効きません** —— この repo が使う Radix は背面を `aria-hidden` で閉じ、
 * `aria-modal` を出しません。逆に後者だけを見ると、背面を閉じずに名乗る実装を取り逃がします。
 *
 * **背面が閉じているかは landmark を起点に見ます。** 触れた要素から辿ると、装飾のアイコンに付く
 * `aria-hidden` を modal と取り違え、modal が無いのに引けなくなります。`main` は本文そのものなので
 * 装飾の理由で隠れることがありません。
 *
 * @returns modal が開いているか
 */
function isModalOpen(): boolean {
  if (document.querySelector('[aria-modal="true"]') !== null) {
    return true;
  }

  const main = document.querySelector("main");

  return main !== null && main.closest('[aria-hidden="true"], [inert]') !== null;
}

/**
 * 触れた位置が、途中までスクロールした入れ子の領域の中か。
 *
 * @param target - 触れた要素
 * @returns 上端に戻る余地のある領域の中なら true
 */
function startsInScrolledRegion(target: EventTarget | null): boolean {
  let element = target instanceof Element ? target : null;

  while (element !== null) {
    if (element.scrollTop > 0 && ["auto", "scroll"].includes(getComputedStyle(element).overflowY)) {
      return true;
    }

    element = element.parentElement;
  }

  return false;
}

/**
 * 画面の上端から引き下げる操作を観測する。
 *
 * @remarks
 * **ブラウザ既定の引き下げ更新を、この観測が生きている間だけ止めます。** 要素の生存期間に
 * 紐付けて付け外しします（理由は同層の README「Design」）。
 *
 * サーバでは `enabled` が false になり、何も描かれません。引くまで見えるものが無いので、
 * hydration の前後で配置は動きません（[rendering.md](../../../../docs/design/rendering.md)）。
 *
 * 引き始める時点で modal が開いているか（{@link isModalOpen}）、触れた位置が途中までスクロール
 * した領域の中なら（{@link startsInScrolledRegion}）、追跡を始めません。
 *
 * @param onRelease - 実行の域まで引いた状態で指を離したときに呼ばれる
 * @returns 引ける環境かどうか、いまの段階、引かれている量
 */
export function usePullGesture(onRelease: () => void): PullGesture {
  const [enabled, setEnabled] = useState(false);
  const [state, setState] = useState<PullState>(PULL_STATE.IDLE);
  const [distance, setDistance] = useState(0);
  const originRef = useRef<number | null>(null);
  const pointerRef = useRef<number | null>(null);
  const distanceRef = useRef(0);
  const releaseRef = useRef(onRelease);

  useEffect(() => {
    releaseRef.current = onRelease;
  }, [onRelease]);

  useEffect(() => {
    const query = window.matchMedia(COARSE_POINTER);
    /** いまの環境が引ける側かどうかを取り込む。 */
    const sync = () => setEnabled(query.matches);

    sync();
    query.addEventListener("change", sync);

    return () => query.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;

    root.style.overscrollBehaviorY = "contain";

    return () => {
      root.style.overscrollBehaviorY = previous;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    /** 引き始めの基準点と、追っている指の識別子を捨てる。 */
    const reset = () => {
      originRef.current = null;
      pointerRef.current = null;
      distanceRef.current = 0;
    };

    /** 追跡をやめ、引かれている見た目を元へ戻す。 */
    const putBack = () => {
      reset();
      setDistance(0);
      setState(PULL_STATE.IDLE);
    };

    /**
     * 指が触れた時点で、引き始めの基準点と追う指を決める。
     *
     * @param event - 触れた操作
     */
    const start = (event: TouchEvent) => {
      // 上端にいないときは通常の scroll。ここで拾うと途中から引き戻す操作を奪う。
      // 2 本目が触れた時点でも降りる。拡大や 2 本指の scroll を引き下げと取り違えない。
      const blocked =
        window.scrollY > 0 ||
        event.touches.length > 1 ||
        startsInScrolledRegion(event.target) ||
        isModalOpen();
      const touch = blocked ? undefined : event.touches[0];

      if (touch === undefined) {
        putBack();

        return;
      }

      originRef.current = touch.clientY;
      pointerRef.current = touch.identifier;
    };

    /**
     * 追っている指の移動に合わせて、引き量と段階を更新する。
     *
     * @param event - 動いた操作
     */
    const move = (event: TouchEvent) => {
      const origin = originRef.current;
      // 追うのは引き始めた指だけ。別の指を基準にすると、基準点が入れ替わって引き量が飛ぶ。
      const current = [...event.touches].find(
        (touch) => touch.identifier === pointerRef.current,
      )?.clientY;

      if (origin === null || current === undefined) {
        return;
      }

      const pulled = Math.max(Math.min((current - origin) * RESISTANCE, MAX_DISTANCE), 0);

      distanceRef.current = pulled;
      setDistance(pulled);

      if (pulled >= TRIGGER_DISTANCE) {
        setState(PULL_STATE.READY);
      } else if (pulled > 0) {
        setState(PULL_STATE.PULLING);
      } else {
        setState(PULL_STATE.IDLE);
      }
    };

    /**
     * 追っている指についての操作か。
     *
     * @param event - 離れた、または取り消された操作
     * @returns 追っている指を含めば true
     */
    const isTracked = (event: TouchEvent) =>
      [...event.changedTouches].some((touch) => touch.identifier === pointerRef.current);

    /**
     * 追っている指が離れた時点で、実行の域に届いていれば呼び出し元へ知らせる。
     *
     * @param event - 離れた操作
     */
    const end = (event: TouchEvent) => {
      if (!isTracked(event)) {
        return;
      }

      const reached = distanceRef.current >= TRIGGER_DISTANCE;

      putBack();

      if (reached) {
        releaseRef.current();
      }
    };

    /**
     * 追っている指の操作が取り消された時点で、再取得せずに元へ戻す。
     *
     * @param event - 取り消された操作
     */
    const cancel = (event: TouchEvent) => {
      if (isTracked(event)) {
        putBack();
      }
    };

    // preventDefault に頼らず overscroll-behavior で既定を止めているため、scroll を止める必要が無い。
    window.addEventListener("touchstart", start, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end, { passive: true });
    window.addEventListener("touchcancel", cancel, { passive: true });

    return () => {
      window.removeEventListener("touchstart", start);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", cancel);
    };
  }, [enabled]);

  return { enabled, state, distance };
}
