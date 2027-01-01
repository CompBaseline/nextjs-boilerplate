"use client";

import dynamic from "next/dynamic";
import { Suspense, useCallback, useState } from "react";

import { useMediaQuery } from "@/capabilities/use-media-query";
import { useOverlayHistory } from "@/components/design-system/overlay/use-overlay-history";
import { mediaBelow } from "@/model/breakpoint";
import type { Cart } from "@/model/cart/cart";
import { useCartStore } from "@/stores/cart-store";

import { CartHeaderToggle } from "../header-toggle/header-toggle";

/**
 * 本文へ被せる姿は、脇に常設できない幅でしか描かれない。
 *
 * @remarks
 * 静的に import すると、被せる器（overlay の機構と中身一式）がどの画面の最初の読み込みにも乗ります。
 * 出るのは `lg` 未満だけなので、そこへ来たときに読みます。
 */
const CartHeaderDrawer = dynamic(() =>
  import("../header-drawer/header-drawer").then((module) => module.CartHeaderDrawer),
);

/** 脇に常設できない幅。タブレットを含む（`docs/rules.md#layout`）。 */
const NARROW = mediaBelow("lg");

/**
 * drawer を読み込むあいだの代わり。何も描かない。
 *
 * @remarks
 * 押された時点で、開いた面として申告します。申告しないと、待つあいだに移った先の画面で drawer が
 * 開きます。
 */
function PendingCartHeaderDrawer() {
  const isOpen = useCartStore((state) => state.isOpen);
  const setOpen = useCartStore((state) => state.setOpen);

  useOverlayHistory({ onOpenChange: setOpen, open: isOpen });

  return null;
}

/** `CartHeaderAction` の props。 */
export type CartHeaderActionProps = {
  /** 表示するカート。 */
  cart: Cart;
};

/**
 * header に置くカートの入口。帯に応じて、押したときに何が開くかを決める。
 *
 * @remarks
 * **ボタンは 1 つで、幅が変わっても、drawer を読み終えても、同じ要素のままです。** 押し下げている
 * 間に要素が替わると、離しても押したことになりません。
 *
 * 脇に常設できる幅では脇の領域が開き、それ未満では本文へ被せる drawer が開きます。drawer の
 * 出し分けを CSS ではなく media query の購読で行うのは、drawer が focus trap を持つためです。
 * CSS で隠しても DOM は残るため、広い幅でも focus が閉じ込められます。
 *
 * drawer を読み込むあいだに押された要求は `stores` が持つので、読み終えた drawer がそのまま開きます。
 *
 * @see Storybook `Features/Cart/HeaderAction`
 */
export function CartHeaderAction({ cart }: CartHeaderActionProps) {
  const isNarrow = useMediaQuery(NARROW);
  const [isDrawerReady, setDrawerReady] = useState(false);
  const markDrawerReady = useCallback(() => setDrawerReady(true), []);

  return (
    <>
      <CartHeaderToggle count={cart.lines.length} opensDialog={isNarrow && isDrawerReady} />
      {isNarrow ? (
        <Suspense fallback={<PendingCartHeaderDrawer />}>
          <CartHeaderDrawer cart={cart} onReady={markDrawerReady} />
        </Suspense>
      ) : null}
    </>
  );
}
