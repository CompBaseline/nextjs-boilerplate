"use client";
import { startTransition, useEffect, useState } from "react";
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
import { sendAndMove } from "../actions";

const NONE = { outer: false, inner: false, wall: false, side: false };
type Name = keyof typeof NONE;
/** 閉じる頼みを断る。 */
const refuse = () => undefined;

export function Screen({ name }: { name: string }) {
  const [on, setOn] = useState(NONE);
  useEffect(() => {
    Object.assign(window, {
      labScreen: {
        name,
        set: (p: Partial<Record<Name, boolean>>) => setOn((now) => ({ ...now, ...p })),
        send: (to: string) => startTransition(() => sendAndMove(to)),
      },
    });
    return () => {
      Object.assign(window, { labScreen: undefined });
    };
  }, [name]);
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
