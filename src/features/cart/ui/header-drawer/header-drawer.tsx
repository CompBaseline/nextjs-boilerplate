"use client";

import { useCallback, useEffect, useRef } from "react";

import { Button } from "@/components/design-system/action/button/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/design-system/overlay/drawer/drawer";
import { isUnfocused, usePersonalFocus } from "@/components/personal-layer";
import type { Cart } from "@/model/cart/cart";
import { useCartStore } from "@/stores/cart-store";

import { AddToCartFailureNotice } from "../../facade/add-to-cart/add-to-cart-failure-notice";
import {
  useAddToCartMemory,
  useOpenCartFailures,
} from "../../facade/add-to-cart/add-to-cart-memory";
import { focusCartEntrance } from "../../focus-target";
import { CartContents } from "../contents/contents";

/** 開いている間に届いた「カートに追加」の失敗。押したボタンはこの面の後ろにあり、そこだけでは気づけない。 */
function AdditionFailures() {
  const memory = useAddToCartMemory();
  const failures = useOpenCartFailures();

  return memory === null
    ? null
    : failures.map((failure) => (
        <AddToCartFailureNotice drop={memory.drop} key={failure.productId} {...failure} />
      ));
}

/** `CartHeaderDrawer` の props。 */
export type CartHeaderDrawerProps = {
  /** 表示するカート。 */
  cart: Cart;
  /** 描かれて、要求に従って開けるようになったときに呼ぶ。 */
  onReady: () => void;
};

/**
 * 脇に常設できない幅での、カートの中身。
 *
 * @remarks
 * 本文へ被せて開く drawer です。開くボタンは持たず、入口（`CartHeaderToggle`）は外にあります。背面は
 * 半透明で覆われ、背面の押下と「閉じる」のどちらでも閉じます。**引き出す操作は押下だけ**で、画面端
 * からの swipe は持ちません。端からの swipe は browser の戻る操作と競合し、どちらが起きるかが端末
 * ごとに変わります。
 *
 * 開閉は `stores` の要求に従います。商品をカートへ入れたときも開く必要があり、その操作は別の
 * feature にあるためです。
 *
 * 閉じたときの focus は、開いたときに focus があった要素へ戻ります。戻せないときは入口が受け取ります。
 *
 * @see Storybook `Features/Cart/HeaderDrawer`
 */
export function CartHeaderDrawer({ cart, onReady }: CartHeaderDrawerProps) {
  const isOpen = useCartStore((state) => state.isOpen);
  const setOpen = useCartStore((state) => state.setOpen);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const { runWhenShown } = usePersonalFocus();
  const focusSurface = useCallback(
    (event: Event) => {
      event.preventDefault();
      runWhenShown(() => surfaceRef.current?.focus());
    },
    [runWhenShown],
  );
  /**
   * 閉じて、focus がどこにも戻らなかったら、入口へ移す。
   *
   * 開いたときの要素へ戻す処理が終わってから確かめる。先に入口へ移すと、戻せるときにも入口を経由する。
   */
  const focusEntranceIfLost = useCallback(() => {
    runWhenShown(() => {
      queueMicrotask(() => {
        if (isUnfocused(document.activeElement)) focusCartEntrance();
      });
    });
  }, [runWhenShown]);

  useEffect(() => {
    onReady();
  }, [onReady]);

  return (
    <Drawer direction="right" onOpenChange={setOpen} open={isOpen}>
      <DrawerContent
        className="flex flex-col"
        onCloseAutoFocus={focusEntranceIfLost}
        onOpenAutoFocus={focusSurface}
        ref={surfaceRef}
      >
        <DrawerHeader>
          <DrawerTitle>カート</DrawerTitle>
          <DrawerDescription>
            {cart.lines.length === 0
              ? "商品が入っていません。"
              : `${cart.lines.length} 点入っています。`}
          </DrawerDescription>
        </DrawerHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
          <AdditionFailures />
          <CartContents cart={cart} />
          <DrawerClose asChild>
            <Button className="w-full" size="sm" type="button" variant="ghost">
              閉じる
            </Button>
          </DrawerClose>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
