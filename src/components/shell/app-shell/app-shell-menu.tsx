"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/design-system/overlay/sheet/sheet";
import { MenuIcon } from "@/components/icon";
import { useShellMenu } from "@/components/shell/shell-menu";

import type { AppShellNavItem } from "./app-shell.definition";
import { AppShellNavLink } from "./app-shell-nav-link";

/** `AppShellMenu` の props。 */
export type AppShellMenuProps = {
  /** 並べる導線。header の横並びと同じものを渡す。 */
  items: readonly AppShellNavItem[];
  /** 導線の末尾へ差す要素。主体を待つ導線がここへ来る（`AppShell` の `menuNavSlot`）。 */
  navSlot?: ReactNode;
};

/**
 * 狭い画面での導線をまとめる side menu。
 *
 * @remarks
 * 選んだ画面へ移ると閉じます。閉じるのは
 * [`OverlayHistoryBridge`](../overlay-history-bridge/README.md) です。
 *
 * @see Storybook `Layout/AppShell`
 */
export function AppShellMenu({ items, navSlot }: AppShellMenuProps) {
  const { open, onOpenChange, onCloseAutoFocus } = useShellMenu();

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="md:hidden" aria-label="メニューを開く">
          <MenuIcon aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent className="w-72" onCloseAutoFocus={onCloseAutoFocus} side="left">
        <SheetHeader>
          <SheetTitle>メニュー</SheetTitle>
        </SheetHeader>
        {/* 送る領域は、上に余白が無いと先頭の導線の focus の枠を切り落とす。 */}
        <nav
          aria-label="メニュー"
          className="-mt-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-4 pt-1 pb-4"
        >
          {items.map((item) => (
            <AppShellNavLink key={item.href} item={item} replace />
          ))}
          {navSlot}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
