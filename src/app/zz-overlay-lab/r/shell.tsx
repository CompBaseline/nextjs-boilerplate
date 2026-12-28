"use client";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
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
  const pathname = usePathname();
  const [bar, setBar] = useState(false);
  const [shownAt, setShownAt] = useState(pathname);
  const [narrow, setNarrow] = useState(true);
  const setCart = useCart((s) => s.set);
  if (shownAt !== pathname) {
    setShownAt(pathname);
    setBar(false);
  }
  // 画面が変わったら閉じる。幅を変えて引き出しが外れただけでは閉じない。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 試作
  useLayoutEffect(
    () => () => {
      setCart(false);
    },
    [pathname, setCart],
  );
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
