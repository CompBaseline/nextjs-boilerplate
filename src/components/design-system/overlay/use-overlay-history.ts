"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { overlayHistoryStore, type Surface } from "./overlay-history-store";

/** 面の重なりの深さ。面の部品が 1 つ被せるごとに 1 増える。 */
export const OverlayDepth = createContext(0);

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
  /**
   * 開閉を切り替えるよう求めるときに呼ぶ。制御する場合は、持ち主が `open` を変える。
   *
   * @remarks
   * `isForced` が真なら、画面を移ったときなどの、断れない求めです。面は閉じるので、送信中などで
   * 閉じるのを断る持ち主も、開いている状態を下ろします。残すと、見えたままの画面では次に開こうとしても
   * 面が出ず、離れた画面では戻ったときに開きます。
   */
  onOpenChange?: (open: boolean, isForced?: boolean) => void;
};

/**
 * 面の Root が受け取る props。開閉の通知だけを {@link OverlayHistoryOptions} のものに替える。
 *
 * @typeParam P - 元の Root の props
 */
export type OverlayRootProps<P> = (P extends unknown ? Omit<P, "onOpenChange"> : never) &
  Pick<OverlayHistoryOptions, "onOpenChange">;

/** 開閉状態と、その切り替え口。 */
export type OverlayHistory = {
  open: boolean;
  setOpen: (open: boolean, isForced?: boolean) => void;
  /** 中に置く面へ渡す深さ。{@link OverlayDepth} に入れる。 */
  innerDepth: number;
};

/**
 * 背面を塞ぐ overlay を、戻る操作で閉じられるようにする。
 *
 * @param options - 開閉の指定
 * @returns 開閉状態と、その切り替え口
 */
export function useOverlayHistory({
  open,
  defaultOpen = false,
  onOpenChange,
}: OverlayHistoryOptions): OverlayHistory {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [asked, setAsked] = useState(0);
  const [isDismissed, setDismissed] = useState(false);
  const depth = useContext(OverlayDepth);
  const isControlled = open !== undefined;
  const requested = isControlled ? open : uncontrolledOpen;
  const surfaceRef = useRef<Surface | null>(null);
  const wasDismissedRef = useRef(false);

  if (!requested && isDismissed) {
    setDismissed(false);
  }

  const currentOpen = requested && !isDismissed;

  const setOpen = useCallback(
    (next: boolean, isForced = false) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }

      if (isForced) {
        onOpenChange?.(next, true);
      } else {
        onOpenChange?.(next);
      }
    },
    [isControlled, onOpenChange],
  );
  const setOpenRef = useRef(setOpen);

  useEffect(() => {
    setOpenRef.current = setOpen;
  }, [setOpen]);

  useEffect(() => overlayHistoryStore.listen(), []);

  // 隠れた画面が戻ると、もう一度走る。隠れている間は持ち主の開閉が 1 回の描画にまとまり、閉じてから
  // 開き直したことに気づけないので、戻った画面が見える前に、閉じた印を下ろして持ち主の値に従う。
  useLayoutEffect(() => {
    if (wasDismissedRef.current) {
      wasDismissedRef.current = false;
      setDismissed(false);
    }
  }, []);

  useEffect(() => {
    if (!currentOpen) {
      return;
    }

    const surface: Surface = {
      depth,
      ask: () => {
        setOpenRef.current(false);
        setAsked((count) => count + 1);
      },
      dismiss: () => {
        wasDismissedRef.current = true;
        setDismissed(true);
        setOpenRef.current(false, true);
      },
    };

    surfaceRef.current = surface;
    overlayHistoryStore.show(surface);

    return () => overlayHistoryStore.hide(surface);
  }, [currentOpen, depth]);

  useEffect(() => {
    if (asked > 0 && surfaceRef.current !== null) {
      overlayHistoryStore.answer(surfaceRef.current);
    }
  }, [asked]);

  return { open: currentOpen, setOpen, innerDepth: depth + 1 };
}
