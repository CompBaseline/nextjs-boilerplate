"use client";

import { createContext, type ReactNode, use, useEffect, useMemo, useState } from "react";

import { useCartStore } from "@/stores/cart-store";
import type { AddToCartState } from "./form-state";

/** 届いた結果と、それがどの商品のものか。 */
export type AddToCartAnswer = {
  /** 送信先が返した結果。 */
  readonly result: AddToCartState;
  /** 入れようとした商品。 */
  readonly productId: string;
  /** 利用者に見せる商品名。 */
  readonly productName: string;
  /** 同じ商品に、結果の分からない送信が残っているか。 */
  readonly isOutcomeOpen: boolean;
};

/** 追加の結果を知らせる口。 */
type AddToCartMemoryControls = {
  /** 届いた結果を知らせる。 */
  readonly report: (answer: AddToCartAnswer) => void;
  /** 見ている人が替わった失敗を捨てる。 */
  readonly drop: (result: AddToCartState) => void;
};

const AddToCartMemoryContext = createContext<AddToCartMemoryControls | null>(null);

const OpenCartFailuresContext = createContext<readonly AddToCartAnswer[]>([]);

/**
 * 「カートに追加」の結果を、カートの中身と商品の両方の外で覚えておく器。
 *
 * @remarks
 * カートを開いている間に届いた失敗を覚え、カートの側へ渡します。押したボタンが、開いたカートの後ろに
 * 隠れるためです。次にカートを開くと、前の失敗は忘れます。
 */
export function AddToCartMemoryProvider({ children }: { children: ReactNode }) {
  const [failures, setFailures] = useState<readonly AddToCartAnswer[]>([]);
  const controls = useMemo<AddToCartMemoryControls>(
    () => ({
      report: (answer) => {
        const { isOpen } = useCartStore.getState();

        setFailures((latest) => {
          const others = latest.filter(({ productId }) => productId !== answer.productId);

          return isOpen && answer.result.status === "error" ? [answer, ...others] : others;
        });
      },
      drop: (result) =>
        setFailures((latest) => latest.filter((failure) => failure.result !== result)),
    }),
    [],
  );

  useEffect(
    () =>
      useCartStore.subscribe((current, previous) => {
        // 閉じた時に忘れると、閉じる動きの途中で知らせだけが先に消える。
        if (current.isOpen && !previous.isOpen) setFailures([]);
      }),
    [],
  );

  return (
    <AddToCartMemoryContext value={controls}>
      <OpenCartFailuresContext value={failures}>{children}</OpenCartFailuresContext>
    </AddToCartMemoryContext>
  );
}

/**
 * 追加の結果を知らせる口を読む。
 *
 * @returns 知らせる口。{@link AddToCartMemoryProvider} に包まれていなければ null
 */
export function useAddToCartMemory(): AddToCartMemoryControls | null {
  return use(AddToCartMemoryContext);
}

/**
 * カートを開いている間に届いた失敗を読む。
 *
 * @returns 失敗。新しいものから並ぶ。{@link AddToCartMemoryProvider} に包まれていなければ空
 */
export function useOpenCartFailures(): readonly AddToCartAnswer[] {
  return use(OpenCartFailuresContext);
}
