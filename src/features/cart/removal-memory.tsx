"use client";

import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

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

const RemovalNoticeContext = createContext<RemovalNotice | null>(null);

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
 * 中身の側に持つとその切り替わりで記憶ごと失われます。
 */
export function CartRemovalNoticeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{
    removed: ReadonlyMap<string, RemovedCartLine>;
    order: readonly string[];
    viewer: string | null;
  }>({ removed: new Map(), order: [], viewer: null });

  // 取り除いた明細と並びは 1 つの更新で動かす。別々に持つと、並びを詰め直す側が「今どれを取り除いて
  // いるか」を知らないまま走り、まだ戻せる明細を並びから落とす。
  const notify = useCallback((line: RemovedCartLine, displayedOrder: readonly string[]) => {
    setState((current) => {
      const own = current.viewer === line.viewer ? current : { removed: [], order: [] };
      const removed = new Map(own.removed).set(line.productId, line);
      const kept = own.order.filter((id) => displayedOrder.includes(id) || removed.has(id));

      return {
        removed,
        viewer: line.viewer,
        order: [...kept, ...displayedOrder.filter((id) => !kept.includes(id))],
      };
    });
  }, []);

  const value = useMemo<RemovalNotice>(() => ({ ...state, notify }), [state, notify]);

  return <RemovalNoticeContext.Provider value={value}>{children}</RemovalNoticeContext.Provider>;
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
  const notice = useContext(RemovalNoticeContext);
  const viewer = useViewerValue();

  return useMemo(
    () =>
      notice === null || notice.viewer === viewer
        ? notice
        : { ...notice, removed: new Map(), order: [] },
    [notice, viewer],
  );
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
