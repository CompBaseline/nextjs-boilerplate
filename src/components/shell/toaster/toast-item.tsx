"use client";

import type { PointerEvent } from "react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/design-system/action/button/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { ProgressClient } from "@/components/design-system/status/progress-client/progress-client";
import { XIcon } from "@/components/icon";
import { usePersonalVisibility } from "@/components/personal-content";

import {
  TOAST_POSITION,
  TOAST_SWIPE_THRESHOLD_PX,
  TOAST_TICK_INTERVAL_MS,
  TOAST_VARIANT,
  type Toast,
  type ToastPosition,
} from "./toaster.definition";

/**
 * 通知を払いのける向き。0 はその軸へ払えないことを表す。
 *
 * @param position - 通知が積まれている隅
 * @returns 横方向と縦方向、それぞれの払いのける向き
 */
function swipeDirection(position: ToastPosition): { horizontal: number; vertical: number } {
  const vertical =
    position === TOAST_POSITION.TOP_LEFT ||
    position === TOAST_POSITION.TOP_CENTER ||
    position === TOAST_POSITION.TOP_RIGHT
      ? -1
      : 1;
  const horizontal =
    position === TOAST_POSITION.TOP_LEFT || position === TOAST_POSITION.BOTTOM_LEFT
      ? -1
      : position === TOAST_POSITION.TOP_RIGHT || position === TOAST_POSITION.BOTTOM_RIGHT
        ? 1
        : 0;

  return { horizontal, vertical };
}

const NO_DRAG = { x: 0, y: 0 };

/** 通知を掴んだポインターと、掴んだ位置。 */
type Grab = { readonly pointerId: number; readonly x: number; readonly y: number };

/** {@link ToastItem} の props。 */
export type ToastItemProps = {
  /** 表示する通知。 */
  toast: Toast;
  /** 閉じたときに `id` を渡す callback。自動で閉じた場合も呼ばれる。 */
  onDismiss: (id: string) => void;
  /** 通知が積まれている隅。払いのける向きを決める。 */
  position: ToastPosition;
  /**
   * 自動で閉じる計時を止めるか。領域が hover / focus されている間に立つ。
   * 掴んでいる間、タブが背面にある間、出した側の区画が隠れている間は、この値によらず止まる。
   */
  paused: boolean;
};

/**
 * 残り時間の計測と、払いのけて閉じる操作を持つ通知 1 件。
 *
 * @remarks
 * 積み方と配置は領域側の責務であり、この component は自分が置かれた向き（`position`）を、
 * 払いのける向きの決定にだけ使う。
 *
 * @see Storybook `Feedback/Toaster`
 */
export function ToastItem({ toast, onDismiss, position, paused }: ToastItemProps) {
  const [remaining, setRemaining] = useState(toast.duration ?? 0);
  const [drag, setDrag] = useState(NO_DRAG);
  const remainingRef = useRef(toast.duration ?? 0);
  const [grab, setGrab] = useState<Grab | null>(null);
  const isHeld = paused || grab !== null;
  const heldRef = useRef(isHeld);
  const { isShown, readIsShown } = usePersonalVisibility();

  if (!isShown && drag !== NO_DRAG) setDrag(NO_DRAG);
  if (!isShown && grab !== null) setGrab(null);

  useLayoutEffect(() => {
    heldRef.current = isHeld;
  }, [isHeld]);

  const dismiss = useCallback(() => onDismiss(toast.id), [onDismiss, toast.id]);
  const runAction = useCallback(() => {
    toast.action?.onClick();
    onDismiss(toast.id);
  }, [onDismiss, toast.action, toast.id]);

  useEffect(() => {
    const duration = toast.duration;
    if (duration === undefined || duration <= 0) return;
    remainingRef.current = duration;
    let measuredAt = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - measuredAt;
      measuredAt = now;
      if (document.hidden || !readIsShown() || heldRef.current) return;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
      setRemaining(remainingRef.current);
      if (remainingRef.current === 0) {
        window.clearInterval(timer);
        onDismiss(toast.id);
      }
    }, TOAST_TICK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [onDismiss, readIsShown, toast.duration, toast.id]);

  const handlePointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const next = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    setGrab((current) =>
      current !== null && current.pointerId !== next.pointerId ? current : next,
    );
  }, []);

  const dismissSwiped = useEffectEvent(dismiss);

  useEffect(() => {
    if (grab === null) return;
    const { horizontal, vertical } = swipeDirection(position);
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    let moved = NO_DRAG;

    /**
     * 掴んだポインターの移動に、通知を付いて行かせる。
     *
     * @param event - ポインターの移動
     */
    const follow = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== grab.pointerId) return;
      moved = {
        x: horizontal === 0 ? 0 : event.clientX - grab.x,
        y: event.clientY - grab.y,
      };
      setDrag(moved);
    };
    /**
     * 掴みを解き、払いのけていれば閉じ、そうでなければ元の位置へ戻す。
     *
     * @param event - ポインターが離れたか、取り消されたこと
     */
    const release = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== grab.pointerId) return;
      setGrab(null);
      const swipedAway =
        (horizontal !== 0 && moved.x * horizontal >= TOAST_SWIPE_THRESHOLD_PX) ||
        moved.y * vertical >= TOAST_SWIPE_THRESHOLD_PX;

      if (swipedAway) dismissSwiped();
      else setDrag(NO_DRAG);
    };

    // 通知の外で離したことも受け取るため、window で聞く。
    window.addEventListener("pointermove", follow, options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    return () => listening.abort();
  }, [grab, position]);

  const dragging = drag.x !== 0 || drag.y !== 0;

  return (
    // 面は不透明にする（理由は同層 README「Responsibility Boundaries」）
    <div
      className="pointer-events-auto touch-none rounded-lg bg-background shadow-lg"
      data-slot="toast"
      onPointerDown={handlePointerDown}
      style={dragging ? { transform: `translate(${drag.x}px, ${drag.y}px)` } : undefined}
    >
      <Alert
        role={toast.variant === TOAST_VARIANT.DESTRUCTIVE ? "alert" : "status"}
        variant={toast.variant}
      >
        <AlertTitle className="font-emphasis">{toast.title}</AlertTitle>
        <AlertDescription className="flex items-center justify-between gap-2">
          <span className="min-w-0 flex-1">{toast.description}</span>
          {toast.action === undefined ? null : (
            <Button onClick={runAction} size="sm" type="button" variant="outline">
              {toast.action.label}
            </Button>
          )}
          <Button
            aria-label="通知を閉じる"
            onClick={dismiss}
            size="sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" />
          </Button>
        </AlertDescription>
        {toast.duration === undefined || toast.duration <= 0 ? null : (
          <ProgressClient
            aria-label={`通知はあと${Math.ceil(remaining / 1000)}秒で閉じます`}
            className="col-start-2 mt-2 h-1"
            indicatorClassName="duration-100 ease-linear"
            max={toast.duration}
            value={remaining}
          />
        )}
      </Alert>
    </div>
  );
}
