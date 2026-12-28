"use client";
import { useEffect, useState } from "react";
import { create } from "zustand";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from "@/components/design-system/overlay/drawer/drawer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/design-system/overlay/sheet/sheet";

/** カートと同じ持ち方。広い幅では脇の領域、狭い幅では引き出しが、同じ値を読む。 */
const useCart = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

function CartDrawer() {
  const { open, set } = useCart();
  return (
    <Drawer onOpenChange={set} open={open}>
      <DrawerContent>
        <DrawerTitle>cart</DrawerTitle>
        <DrawerDescription>説明</DrawerDescription>
      </DrawerContent>
    </Drawer>
  );
}
export function Shell() {
  const [bar, setBar] = useState(false);
  const [narrow, setNarrow] = useState(true);
  const setCart = useCart((s) => s.set);
  useEffect(() => {
    Object.assign(window, {
      labShell: {
        set: (p: { bar?: boolean; cart?: boolean }) => {
          if (p.bar !== undefined) setBar(p.bar);
          if (p.cart !== undefined) setCart(p.cart);
        },
        narrow: setNarrow,
      },
    });
    return () => {
      Object.assign(window, { labShell: undefined });
    };
  }, [setCart]);
  return (
    <>
      <Sheet onOpenChange={setBar} open={bar}>
        <SheetContent>
          <SheetTitle>bar</SheetTitle>
          <SheetDescription>説明</SheetDescription>
        </SheetContent>
      </Sheet>
      {narrow ? <CartDrawer /> : null}
    </>
  );
}
