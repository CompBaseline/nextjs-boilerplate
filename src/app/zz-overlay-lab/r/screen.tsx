"use client";
import { startTransition, useCallback, useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/design-system/overlay/alert-dialog/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/design-system/overlay/dialog/dialog";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { renew, sendAndMove } from "../actions";

const NONE = { outer: false, inner: false, wall: false, side: false };
type Name = keyof typeof NONE;
/** 一覧の読み足しと同じ書き方で、件数を URL へ書く。 */
const more = () => {
  const url = new URL(window.location.href);
  url.searchParams.set("first", "2");
  overlayHistoryStore.rewrite(url);
};

export function Screen({ name }: { name: string }) {
  const [on, setOn] = useState(NONE);
  useEffect(() => {
    Object.assign(window, {
      labScreen: {
        name,
        set: (p: Partial<Record<Name, boolean>>) => setOn((now) => ({ ...now, ...p })),
        send: (to: string) => startTransition(() => sendAndMove(to)),
        renew: () => startTransition(() => renew()),
        more,
      },
    });
    return () => {
      Object.assign(window, { labScreen: undefined });
    };
  }, [name]);
  /** 閉じる頼みは断り、画面を離れて閉じたときだけ受け入れる。 */
  const refuse = useCallback((next: boolean, isForced?: boolean) => {
    if (isForced) setOn((now) => ({ ...now, wall: next }));
  }, []);
  const change = (n: Name) => (next: boolean) => setOn((now) => ({ ...now, [n]: next }));
  return (
    <main>
      <h1>{name}</h1>
      <Dialog onOpenChange={change("outer")} open={on.outer}>
        <DialogContent>
          <DialogTitle>outer</DialogTitle>
          <DialogDescription>説明</DialogDescription>
        </DialogContent>
        <Dialog onOpenChange={change("inner")} open={on.inner}>
          <DialogContent>
            <DialogTitle>inner</DialogTitle>
            <DialogDescription>説明</DialogDescription>
          </DialogContent>
        </Dialog>
      </Dialog>
      <Dialog onOpenChange={change("side")} open={on.side}>
        <DialogContent>
          <DialogTitle>side</DialogTitle>
          <DialogDescription>説明</DialogDescription>
        </DialogContent>
      </Dialog>
      <AlertDialog onOpenChange={refuse} open={on.wall}>
        <AlertDialogContent>
          <AlertDialogTitle>wall</AlertDialogTitle>
          <AlertDialogDescription>説明</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
