"use client";

import { createContext, type ReactNode, use, useEffect, useMemo, useRef, useState } from "react";

import { useMediaQuery } from "@/capabilities/use-media-query";
import { readViewerPair } from "@/capabilities/use-viewer-pair";
import { mediaBelow } from "@/model/breakpoint";
import { MAX_OPEN_SUBMISSIONS } from "@/model/open-submission";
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

/** 届いた結果を知らせた答え。 */
export type AdditionReceipt = {
  /** 後に押した同じ商品の結果がもう届いていれば false で、その結果は知らせに使わない。 */
  readonly isLatest: boolean;
  /** その追加の印。 */
  readonly mark: AdditionMark;
};

/** 始めた追加 1 回。 */
export type Addition = {
  /** 送信先へ渡す直前の結果。結果の分からない追加の履歴は、器が覚えている分に替えてある。 */
  readonly previous: AddToCartState;
  /** 届いた結果を知らせる。 */
  readonly report: (answer: AddToCartAnswer) => AdditionReceipt;
};

/** 追加の始まりと、捨てる失敗を知らせる口。 */
type AddToCartMemoryControls = {
  /** 追加を始めることを知らせる。送る直前に呼ぶ。 */
  readonly start: (previous: AddToCartState) => Addition;
  /** 見ている人が替わった失敗を捨てる。 */
  readonly drop: (result: AddToCartState) => void;
};

const AddToCartMemoryContext = createContext<AddToCartMemoryControls | null>(null);

const OpenCartFailuresContext = createContext<readonly AddToCartAnswer[]>([]);

/** 結果が届いた追加の、前後を比べるための印。 */
export type AdditionMark = {
  /** 入れようとした商品。 */
  readonly productId: string;
  /** 押した順。 */
  readonly order: number;
  /** 結果が届いた順。 */
  readonly arrival: number;
  /** 押したときの、ログインの印の組。 */
  readonly pair: string;
};

/** 商品ごとの、最後の成功。後に押した同じ商品の結果がもう届いていた成功は含まない。 */
const LastAddedContext = createContext<ReadonlyMap<string, AdditionMark>>(new Map());

/** カートが、本文へ被せる引き出しで開く幅。`CartHeaderAction` と同じ。 */
const NARROW = mediaBelow("lg");

/** 覚えている履歴 1 つが、どの追加のものか。 */
type OpenAddition = {
  /** 入れようとした商品。 */
  readonly productId: string;
  /** 最後に、この履歴を返した追加の順。 */
  readonly order: number;
};

/** 結果の分からない追加の履歴。新しいものから並ぶ。 */
type OpenAdditions = ReadonlyMap<string, OpenAddition>;

/**
 * 届いた結果で、結果の分からない追加の履歴を進める。
 *
 * @remarks
 * 動かすのは、結果が届いた商品の履歴だけです。結果にはほかの商品の履歴も載りますが、送った時点の写しです。
 * 送っている間に、後の追加が返した履歴は残します。
 *
 * 迷うときは覚える側に倒し、先にカートを確かめてもらいます。
 *
 * @param open - いま覚えている履歴
 * @param sent - その追加の送信に載せた履歴
 * @param addition - 結果が届いた追加
 * @param returned - 結果に載って返ってきた履歴
 * @returns 進めた後の履歴。上限を超えた古いものは落とす
 */
function afterAnswer(
  open: OpenAdditions,
  sent: OpenAdditions,
  addition: OpenAddition,
  returned: readonly string[],
): OpenAdditions {
  const { order, productId } = addition;
  const own = returned.filter(
    (submission) => (sent.get(submission) ?? addition).productId === productId,
  );
  const next = new Map(
    [...open].filter(
      ([submission, entry]) =>
        entry.productId !== productId ||
        entry.order > order ||
        !sent.has(submission) ||
        own.includes(submission),
    ),
  );

  for (const submission of own) {
    next.set(submission, {
      productId,
      order: Math.max(order, next.get(submission)?.order ?? 0),
    });
  }

  return new Map(
    [...next].sort(([, a], [, b]) => b.order - a.order).slice(0, MAX_OPEN_SUBMISSIONS),
  );
}

/**
 * 「カートに追加」の結果を、カートの中身と商品の両方の外で覚えておく器。
 *
 * @remarks
 * ボタンより長く残る物を、ここで覚えます。
 *
 * - 押した順。先に押した操作の応答で、後の操作の結果を置き換えません
 * - 結果の分からない追加の履歴。どのボタンから送っても、次の送信に引き継ぎます
 * - カートの引き出しが開いている間に届いた失敗。押したボタンが引き出しの後ろに隠れるので、カートの側へ
 *   渡します。次にカートを開くと、前の失敗は忘れます
 * - 商品ごとの最後の成功。ほかのボタンの下に残る前の失敗を、下げてよいか決めるのに使います
 */
export function AddToCartMemoryProvider({ children }: { children: ReactNode }) {
  const [failures, setFailures] = useState<readonly AddToCartAnswer[]>([]);
  const [lastAdded, setLastAdded] = useState<ReadonlyMap<string, AdditionMark>>(new Map());
  const lastOrderRef = useRef(0);
  const lastArrivalRef = useRef(0);
  const answeredRef = useRef<Map<string, number>>(new Map());
  const openRef = useRef<OpenAdditions>(new Map());
  const isNarrow = useMediaQuery(NARROW);
  const isNarrowRef = useRef(isNarrow);
  const controls = useMemo<AddToCartMemoryControls>(
    () => ({
      start: (previous) => {
        lastOrderRef.current += 1;
        const order = lastOrderRef.current;
        const sent = openRef.current;
        const pair = readViewerPair();

        return {
          previous: { ...previous, openSubmissions: [...sent.keys()] },
          report: (answer) => {
            const { productId, result } = answer;
            const isDrawerOpen = isNarrowRef.current && useCartStore.getState().isOpen;

            openRef.current = afterAnswer(
              openRef.current,
              sent,
              { productId, order },
              result.openSubmissions ?? [],
            );
            lastArrivalRef.current += 1;
            const mark = { productId, order, arrival: lastArrivalRef.current, pair };
            if (order < (answeredRef.current.get(productId) ?? 0)) return { isLatest: false, mark };
            answeredRef.current.set(productId, order);
            if (result.status === "success") {
              setLastAdded((latest) => new Map([...latest, [productId, mark]]));
            }

            setFailures((latest) => {
              const others = latest.filter((failure) => failure.productId !== productId);

              return isDrawerOpen && result.status === "error" ? [answer, ...others] : others;
            });

            return { isLatest: true, mark };
          },
        };
      },
      drop: (result) =>
        setFailures((latest) => latest.filter((failure) => failure.result !== result)),
    }),
    [],
  );

  useEffect(() => {
    isNarrowRef.current = isNarrow;
  }, [isNarrow]);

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
      <OpenCartFailuresContext value={failures}>
        <LastAddedContext value={lastAdded}>{children}</LastAddedContext>
      </OpenCartFailuresContext>
    </AddToCartMemoryContext>
  );
}

/**
 * 追加の始まりを知らせる口を読む。
 *
 * @returns 知らせる口。{@link AddToCartMemoryProvider} に包まれていなければ null
 */
export function useAddToCartMemory(): AddToCartMemoryControls | null {
  return use(AddToCartMemoryContext);
}

/**
 * カートの引き出しが開いている間に届いた失敗を読む。
 *
 * @returns 失敗。新しいものから並ぶ。{@link AddToCartMemoryProvider} に包まれていなければ空
 */
export function useOpenCartFailures(): readonly AddToCartAnswer[] {
  return use(OpenCartFailuresContext);
}

/**
 * 失敗した追加の後に、同じ商品を別のボタンから追加できたかを読む。
 *
 * @remarks
 * 数えるのは、後から押して、失敗より後に届いた成功だけです。それより後に押した追加がもう失敗していれば、
 * その成功は数えません。押したボタンが裏の画面にあると、どこにも失敗が出なくなるためです。
 *
 * 押したときのログインの印が違えば、別の人の追加かもしれないので数えません。
 *
 * @param failed - 失敗した追加の印。無ければ null
 * @returns 追加できていれば true
 */
export function useIsAddedSince(failed: AdditionMark | null): boolean {
  const added = use(LastAddedContext).get(failed?.productId ?? "");

  return (
    failed !== null &&
    added !== undefined &&
    added.order > failed.order &&
    added.arrival > failed.arrival &&
    added.pair === failed.pair
  );
}
