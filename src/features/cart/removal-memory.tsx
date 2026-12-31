"use client";

import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

import { type PersonalEnclosure, usePersonalEnclosure } from "@/components/personal-content";
import { useViewerValue } from "@/components/viewer-boundary";

/** 取り除いた明細のうち、戻すために要る値。 */
export type RemovedCartLine = {
  productId: string;
  /** 利用者に見せる名前。 */
  name: string;
  /** 取り除いた時点の数量。戻すときはこの数量で入れ直す。 */
  quantity: number;
  /** 取り除いたときに画面を見ていた人の値。同じ人にだけ戻させる。 */
  viewer: string;
};

type RemovalNotice = {
  /** 取り除いた明細。商品で引ける。 */
  removed: ReadonlyMap<string, RemovedCartLine>;
  /** 画面が見せていた並び。取り除いた明細も、消える前に居た場所に残る。 */
  order: readonly string[];
  /** 並びを見ていた人の値。まだ何も取り除いていなければ null。 */
  viewer: string | null;
  /** 取り除いたことと、そのとき画面が並べていた順を知らせる。 */
  notify: (line: RemovedCartLine, displayedOrder: readonly string[]) => void;
};

/** 取り除いた明細と並びの記憶。 */
type RemovalMemory = Omit<RemovalNotice, "notify"> & {
  /** 取り除いたときの、人ごとの区画。まだ何も取り除いていなければ null。 */
  readonly enclose: PersonalEnclosure | null;
};

/** 器が配る、記憶と覚える口。 */
type RemovalMemoryStore = RemovalMemory & {
  /** 取り除いた明細を、そのときの並びと、囲んでいた区画と一緒に覚える。 */
  readonly remember: (
    line: RemovedCartLine,
    displayedOrder: readonly string[],
    enclose: PersonalEnclosure,
  ) => void;
};

const NOTHING_REMOVED: RemovalMemory = {
  removed: new Map(),
  order: [],
  viewer: null,
  enclose: null,
};

const RemovalMemoryContext = createContext<RemovalMemoryStore | null>(null);

/** 今まさに画面が並べている順。取り除いた時点の姿を覚えるために読む。 */
const DisplayedOrderContext = createContext<readonly string[]>([]);

/**
 * 取り除いた明細と、画面が見せていた並びを覚えておく器。
 *
 * @remarks
 * **どちらもサーバが持たない情報です。** 取り除いた明細はサーバの応答から既に消えており、並びは
 * 画面の見え方そのものです。サーバの応答から直前の姿を組み立て直すのではなく、見せていた側が
 * そのまま覚えます。
 *
 * **カートの器よりも外に置きます。** 最後の 1 件を取り除くとカートの表示自体が空の姿へ変わるため、
 * 中身の側に持つとその切り替わりで記憶ごと失われます。そのため、取り除いたときの人ごとの区画を
 * ここにも置き、その区画が捨てられたら記憶も捨てます。
 */
export function CartRemovalNoticeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(NOTHING_REMOVED);

  // 明細と並びは 1 つの更新で動かす。別々に持つと、並びを詰め直す側が「今どれを取り除いて
  // いるか」を知らないまま走り、まだ戻せる明細を並びから落とす。
  const remember = useCallback<RemovalMemoryStore["remember"]>((line, displayedOrder, enclose) => {
    setState((current) => {
      const own = current.viewer === line.viewer ? current : NOTHING_REMOVED;
      const removed = new Map(own.removed).set(line.productId, line);
      const kept = own.order.filter((id) => displayedOrder.includes(id) || removed.has(id));

      return {
        removed,
        viewer: line.viewer,
        enclose,
        order: [...kept, ...displayedOrder.filter((id) => !kept.includes(id))],
      };
    });
  }, []);

  const forget = useCallback(() => setState(NOTHING_REMOVED), []);
  const value = useMemo<RemovalMemoryStore>(() => ({ ...state, remember }), [state, remember]);

  return (
    <RemovalMemoryContext.Provider value={value}>
      {children}
      {state.enclose?.(null, forget)}
    </RemovalMemoryContext.Provider>
  );
}

/**
 * 取り消しの器へ知らせる口。
 *
 * @remarks
 * 器の外でも操作は成立します（器を持たない場所に置いた 1 行だけの story など）。その場合は
 * 取り消しが出ないだけで、削除そのものは通ります。
 *
 * 画面を見ている人が変わったら、前の人が取り除いた明細も並びも返しません。器は、人が変わっても作り直されない
 * 外側にあるためです。
 *
 * @returns 器が無ければ null
 */
export function useCartRemovalNotice(): RemovalNotice | null {
  const memory = useContext(RemovalMemoryContext);
  const viewer = useViewerValue();
  const enclose = usePersonalEnclosure();
  const remember = memory?.remember;
  const notify = useMemo<RemovalNotice["notify"] | null>(
    () =>
      remember === undefined
        ? null
        : (line, displayedOrder) => remember(line, displayedOrder, enclose),
    [enclose, remember],
  );

  return useMemo(() => {
    if (memory === null || notify === null) return null;

    const { removed, order } = memory.viewer === viewer ? memory : NOTHING_REMOVED;

    return { removed, order, viewer: memory.viewer, notify };
  }, [memory, notify, viewer]);
}

/**
 * 今まさに画面が並べている順を配る。
 *
 * @remarks
 * 並びを知っているのは並べている器だけです。行 1 つずつに順を持たせると、行の数だけ同じ一覧を
 * 運ぶことになります。
 */
export function CartDisplayedOrder({
  order,
  children,
}: {
  /** 描画する並び。 */
  order: readonly string[];
  children: ReactNode;
}) {
  return <DisplayedOrderContext.Provider value={order}>{children}</DisplayedOrderContext.Provider>;
}

/**
 * 今まさに画面が並べている順。器の外では空。
 *
 * @returns 並べている商品 ID の列
 */
export function useDisplayedOrder(): readonly string[] {
  return useContext(DisplayedOrderContext);
}

/**
 * いま戻せる明細。
 *
 * @remarks
 * 判定は**カートの中身から導きます**。取り除いた商品がまだ居るなら、削除が通らなかったか、既に
 * 戻したかのどちらかです。取り下げの合図を操作の側から受け取らないのは、合図を送る部品（削除の
 * ボタン）が送った直後に消えるためです。
 *
 * @param presentProductIds - いまカートに入っている商品
 * @returns 商品 ID で引ける、いま戻せる明細
 */
export function usePendingRemovals(
  presentProductIds: readonly string[],
): ReadonlyMap<string, RemovedCartLine> {
  const notice = useCartRemovalNotice();
  const removed = notice?.removed;

  return useMemo(
    () =>
      new Map(
        [...(removed ?? new Map<string, RemovedCartLine>())].filter(
          ([productId]) => !presentProductIds.includes(productId),
        ),
      ),
    [removed, presentProductIds],
  );
}
