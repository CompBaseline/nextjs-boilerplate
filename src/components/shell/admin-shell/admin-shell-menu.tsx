"use client";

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
import type { AdminShellNavGroup } from "./admin-shell.definition";
import { AdminShellNav } from "./admin-shell-nav";

/** `AdminShellMenu` の props。 */
export type AdminShellMenuProps = {
  /** 並べる導線のまとまり。脇に常設する一覧と同じものを渡す。 */
  groups: readonly AdminShellNavGroup[];
};

/**
 * 脇に一覧を常設できない幅で、同じ導線を overlay へ畳む入口。
 *
 * @remarks
 * 出す中身は脇の一覧と同じです。幅によって導線の顔ぶれが変わると、狭い画面でだけ辿り着けない
 * 場所ができます。
 *
 * 選んだ画面へ移ると閉じます。閉じるのは
 * [`OverlayHistoryBridge`](../overlay-history-bridge/README.md) です。
 *
 * @see Storybook `Layout/AdminShell`
 */
export function AdminShellMenu({ groups }: AdminShellMenuProps) {
  const { open, onOpenChange, onCloseAutoFocus } = useShellMenu();

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="lg:hidden" aria-label="メニューを開く">
          <MenuIcon aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent className="w-72" onCloseAutoFocus={onCloseAutoFocus} side="left">
        <SheetHeader>
          <SheetTitle>メニュー</SheetTitle>
        </SheetHeader>
        {/* 送る領域は、上に余白が無いと先頭の要素の focus の枠を切り落とす。 */}
        <AdminShellNav
          className="-mt-1 min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4"
          groups={groups}
          label="管理メニュー"
          replace
        />
      </SheetContent>
    </Sheet>
  );
}
