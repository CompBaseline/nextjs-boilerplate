"use client";

import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

import { useViewerValue } from "@/components/viewer-boundary";

/** カートを空にする確認を開く求め。 */
type CartClearRequest = {
  /** まだ受け取られていない求めが、いま画面を開いている人のものか。無ければ `none`。 */
  readonly pending: "none" | "own" | "others";
  /** いま画面を開いている人の求めを出す。 */
  readonly request: () => void;
  /** 求めを受け取ったことにする。だれの求めでも取り下げる。 */
  readonly settle: () => void;
};

/** 求めを出した人の値と、その書き換え。 */
type CartClearRequester = {
  readonly requester: string | null;
  readonly setRequester: (requester: string | null) => void;
};

const CartClearRequestContext = createContext<CartClearRequester>({
  requester: null,
  setRequester: () => undefined,
});

/**
 * カートを空にする確認を開く求めを、内側に配る。
 *
 * @remarks
 * 求めを出す側と受け取る側の両方を包みます。人ごとの中身の外に置くため、求めには出した人の値を添えます。
 */
export function CartClearRequestProvider({ children }: { readonly children: ReactNode }) {
  const [requester, setRequester] = useState<string | null>(null);
  const value = useMemo(() => ({ requester, setRequester }), [requester]);

  return <CartClearRequestContext value={value}>{children}</CartClearRequestContext>;
}

/**
 * カートを空にする確認を開く求めを読む。
 *
 * @returns 求めと、それを出す操作、受け取る操作。{@link CartClearRequestProvider} の外では、出しても何も起きない
 */
export function useCartClearRequest(): CartClearRequest {
  const viewer = useViewerValue();
  const { requester, setRequester } = useContext(CartClearRequestContext);
  const owner = requester === viewer ? "own" : "others";

  return {
    pending: requester === null ? "none" : owner,
    request: useCallback(() => setRequester(viewer), [setRequester, viewer]),
    settle: useCallback(() => setRequester(null), [setRequester]),
  };
}
