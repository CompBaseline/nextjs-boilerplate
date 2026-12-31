"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const openMenus = new Set<(next: HTMLElement) => void>();

/**
 * 開いている外枠のメニューを閉じ、閉じ終えたらフォーカスを移す。
 *
 * @param next - フォーカスを移す要素。閉じ終えたときに文書から外れていれば、移さない
 */
export function closeShellMenus(next: HTMLElement): void {
  for (const close of openMenus) close(next);
}

/** メニューの面へ渡す、開閉の状態と操作。 */
export type ShellMenu = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 面を閉じ終えたときの、フォーカスの戻し方。外から閉じられたときだけ、既定の戻し方に代わる。 */
  readonly onCloseAutoFocus: (event: Event) => void;
};

/**
 * 外枠のメニューの開閉を持ち、{@link closeShellMenus} で外からも閉じられるようにする。
 *
 * @returns 面へ渡す開閉の状態と操作
 */
export function useShellMenu(): ShellMenu {
  const [open, setOpen] = useState(false);
  const next = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    next.current = null;
    /**
     * 閉じて、フォーカスの移し先を覚える。
     *
     * @param target - フォーカスを移す要素
     */
    const close = (target: HTMLElement) => {
      next.current = target;
      setOpen(false);
    };
    openMenus.add(close);

    return () => {
      openMenus.delete(close);
    };
  }, [open]);

  /**
   * 外から閉じられ、移し先が残っていれば、そこへフォーカスを移す。
   *
   * @param event - 面を閉じ終えた知らせ。移すときは、既定の戻し方を止める
   */
  const onCloseAutoFocus = useCallback((event: Event) => {
    if (next.current?.isConnected !== true) return;
    event.preventDefault();
    next.current.focus();
  }, []);

  return { open, onOpenChange: setOpen, onCloseAutoFocus };
}
