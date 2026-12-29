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
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="md:hidden" aria-label="メニューを開く">
          <MenuIcon aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72">
        <SheetHeader>
          <SheetTitle>メニュー</SheetTitle>
        </SheetHeader>
        <nav aria-label="メニュー" className="flex flex-col gap-1 px-4 pb-4">
          {items.map((item) => (
            <AppShellNavLink key={item.href} item={item} replace />
          ))}
          {navSlot}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
