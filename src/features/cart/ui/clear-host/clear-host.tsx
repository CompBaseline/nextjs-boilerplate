"use client";

import dynamic from "next/dynamic";
import { Suspense, useEffect, useRef, useState } from "react";

import { useOverlayHistory } from "@/components/design-system/overlay/use-overlay-history";

import { useCartClearRequest } from "../../clear-request";
import { type CartClearing, useCartClearing } from "../../use-cart-clearing";

/** 確認は求められるまで要らないので、最初の読み込みに載せない。 */
const CartClearDialog = dynamic(() =>
  import("../clear-dialog/clear-dialog").then((module) => module.CartClearDialog),
);

/**
 * 確認を読み込むあいだの代わり。
 *
 * @remarks
 * 開いた面として申告します。申告しないと、待つあいだに移った先の画面で確認が開きます。
 */
function PendingCartClearDialog({ clearing }: { readonly clearing: CartClearing }) {
  useOverlayHistory({ onOpenChange: clearing.dialog.onOpenChange, open: clearing.isOpen });

  return null;
}

/**
 * 脇のカートと引き出しから求められた、カートを空にする確認の持ち主。
 *
 * @remarks
 * ほかの人が出した求めでは開かず、その求めを捨てます。
 *
 * 確認を開いた操作は、引き出しと一緒に消えることがあります。ここには戻し先を渡さず、閉じた後の
 * focus の行き先は {@link useCartClearing} に任せます。
 *
 * @see Storybook `Features/Cart/ClearHost`
 */
export function CartClearHost() {
  const { pending, settle } = useCartClearRequest();
  const noOpenerRef = useRef<HTMLElement>(null);
  const clearing = useCartClearing(noOpenerRef);
  const { isOpen, open } = clearing;
  const [isNeeded, setIsNeeded] = useState(false);

  if (isOpen && !isNeeded) {
    setIsNeeded(true);
  }

  useEffect(() => {
    if (pending === "none") return;

    settle();
    if (pending === "own") open();
  }, [open, pending, settle]);

  return isNeeded ? (
    <Suspense fallback={<PendingCartClearDialog clearing={clearing} />}>
      <CartClearDialog clearing={clearing} />
    </Suspense>
  ) : null;
}
