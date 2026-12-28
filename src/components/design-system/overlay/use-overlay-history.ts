"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { overlayHistoryStore, type Surface } from "./overlay-history-store";

/**
 * 履歴に積んだ 1 件が、どの overlay のものかを示す印。
 *
 * @remarks
 * 印は overlay ごとに異なる値を持ちます。有無だけを見ると、重ねて開いた内側から戻ったときに
 * 外側の印を自分のものと読み違えます。
 */
const OVERLAY_HISTORY_MARKER = "overlayHistory";

/** {@link useOverlayHistory} が受け取る開閉の指定。Radix の Root と同じ形。 */
export type OverlayHistoryOptions = {
  /** 外から制御する場合の開閉状態。 */
  open?: boolean;
  /**
   * 制御しない場合の初期状態。
   *
   * @defaultValue false
   */
  defaultOpen?: boolean;
  /** 開閉が変わったときに呼ぶ。 */
  onOpenChange?: (open: boolean) => void;
};

/** 開閉状態と、その切り替え口。 */
export type OverlayHistory = {
  open: boolean;
  setOpen: (open: boolean) => void;
};

/**
 * 背面を塞ぐ overlay を、戻る操作で閉じられるようにする。
 *
 * @remarks
 * **開いた時点で履歴を 1 つ積みます。** 戻る操作の意味は「いま被さっているものを外す」であって
 * 「前の画面へ移る」ではありません。積まないと、被せたまま戻ったときに画面ごと移り、読んでいた
 * 内容も入力も失われます。
 *
 * **閉じる操作で閉じたときは、積んだぶんを戻します。** 打ち消さないと、開いて閉じただけで履歴が
 * 1 つ増え、戻る操作が何も起きない回になります。
 *
 * **画面を移す操作で閉じたときは戻しません。** 移った先で戻すと、遷移そのものが取り消されます。
 * 積んだ時点の URL と印の両方を見て、自分の 1 件がまだ最前面にあるときだけ戻します。
 *
 * **この判定が見分けられるのは、URL が既に動いた遷移だけです。** 閉じる操作と client 側の遷移を
 * 同時に撃つと、戻しが遷移を消します。overlay の中から遷移するときは、遷移が届いたことで閉じて
 * ください（`docs/rules.md#ui-parts`）。
 *
 * 制御されている（`open` を渡された）場合も同じように積みます。開閉の持ち主が誰であっても、
 * 戻る操作の意味は変わらないためです。
 *
 * @returns 開閉状態と、その切り替え口
 */
export function useOverlayHistory({
  open,
  defaultOpen = false,
  onOpenChange,
}: OverlayHistoryOptions): OverlayHistory {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [asked, setAsked] = useState(0);
  const isControlled = open !== undefined;
  const currentOpen = isControlled ? open : uncontrolledOpen;
  const surfaceRef = useRef<Surface | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );
  const setOpenRef = useRef(setOpen);
  useEffect(() => {
    setOpenRef.current = setOpen;
  }, [setOpen]);

  useEffect(() => overlayHistoryStore.listen(), []);

  useEffect(() => {
    if (!currentOpen) return;
    surfaceRef.current ??= overlayHistoryStore.create(() => {
      setOpenRef.current(false);
      setAsked((n) => n + 1);
    });
    const surface = surfaceRef.current;
    overlayHistoryStore.show(surface);
    return () => overlayHistoryStore.hide(surface);
  }, [currentOpen]);

  useEffect(() => {
    if (asked > 0 && surfaceRef.current !== null) overlayHistoryStore.answer(surfaceRef.current);
  }, [asked]);

  return { open: currentOpen, setOpen };
}
