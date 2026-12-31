import { getShippablePurchases, getShippedPurchases } from "@/adapters/server/api/purchases";

import type { DeliveryAction, ShipmentAction } from "./form-state";
import { ShipmentQueueView } from "./view";

/** 発送済みの注文を 1 度に読む件数。契約が受け付ける最大。 */
const SHIPPED_PAGE_SIZE = 200;

/** 発送済みの注文を読む回数の上限。 */
const SHIPPED_PAGE_LIMIT = 10;

/**
 * 発送済みの注文を、終わりか上限まで読む。
 *
 * @remarks
 * 契約は新しい順に返すので、古い順へ並べ直します。上限で止まったときに欠けるのは、最も古い側です
 * （[機能要件](../../../../docs/spec/route/admin/shipments/page.function.md#awaiting-delivery-confirmation)）。
 *
 * @returns 古い順の注文と、読み切れずに欠けた注文があるか
 */
async function readShippedPurchases() {
  let page = await getShippedPurchases(SHIPPED_PAGE_SIZE);
  const items = [...page.items];

  for (let count = 1; count < SHIPPED_PAGE_LIMIT && page.nextCursor !== null; count += 1) {
    page = await getShippedPurchases(SHIPPED_PAGE_SIZE, page.nextCursor);
    items.push(...page.items);
  }

  return { items: items.toReversed(), partial: page.nextCursor !== null };
}

/** `ShipmentQueueResults` の props。 */
export type ShipmentQueueResultsProps = {
  /** 発送の送信先。 */
  shipAction: ShipmentAction;
  /** 配達の確認の送信先。 */
  deliverAction: DeliveryAction;
};

/**
 * 発送待ちと発送済みの取得。
 *
 * @remarks
 * 取得だけを持ちます。見た目を持たないのは、待機の境界がこの取得に掛かるためで、境界の内側が
 * 取得と描画の両方を抱えると、描画の都合で境界の位置が動きます。
 *
 * **片方だけの失敗を許しません。** どちらも同じ担当者が続けて使うもので、片方だけが出ている画面は
 * 「何かが壊れている」以上のことを伝えないためです
 * （[機能要件](../../../../docs/spec/route/admin/shipments/page.function.md#fetching)）。
 */
export async function ShipmentQueueResults({
  shipAction,
  deliverAction,
}: ShipmentQueueResultsProps) {
  const [groups, shipped] = await Promise.all([getShippablePurchases(), readShippedPurchases()]);

  return (
    <ShipmentQueueView
      deliverAction={deliverAction}
      groups={groups}
      shipAction={shipAction}
      shipped={shipped.items}
      shippedPartial={shipped.partial}
    />
  );
}
