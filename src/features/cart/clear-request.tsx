"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

/** カートを空にする確認を開く求め。 */
type CartClearRequest = {
  /** 求めが出ていて、まだ受け取られていないか。 */
  readonly isRequested: boolean;
  /** 求めを出すか、受け取ったことにする。 */
  readonly setRequested: (isRequested: boolean) => void;
};

const CartClearRequestContext = createContext<CartClearRequest>({
  isRequested: false,
  setRequested: () => undefined,
});

/**
 * カートを空にする確認を開く求めを、内側に配る。
 *
 * @remarks
 * 求めを出す側と受け取る側の両方を包みます。
 */
export function CartClearRequestProvider({ children }: { readonly children: ReactNode }) {
  const [isRequested, setRequested] = useState(false);
  const value = useMemo(() => ({ isRequested, setRequested }), [isRequested]);

  return <CartClearRequestContext value={value}>{children}</CartClearRequestContext>;
}

/**
 * カートを空にする確認を開く求めを読む。
 *
 * @returns 求めと、それを出す操作。{@link CartClearRequestProvider} の外では、出しても何も起きない
 */
export function useCartClearRequest(): CartClearRequest {
  return useContext(CartClearRequestContext);
}
