import type { CouponDiscountValues } from "../../coupon-discount";
import type { CouponScopeValues } from "../../coupon-scope";
import { discountDetail, readableWallClock, scopeDetail } from "../../coupon-summary";
import { type CampaignOwnValues, normalizeCampaignCode } from "./campaign-rules";

/** 確認に並べる 1 行。 */
type CampaignSummaryRow = { readonly term: string; readonly detail: string };

/** 確認に要るもの一式。 */
export type CampaignConfirmation = {
  /** 人に見せる復唱。 */
  readonly summary: readonly CampaignSummaryRow[];
};

/**
 * 確認に要るもの（送る値と、人に見せる復唱）を揃える。
 *
 * @remarks
 * 復唱のコードは**保存される綴り**で見せます。打った綴りのまま見せると、確認で読んだ綴りと
 * 保存された綴りが食い違います。日時は打った壁時計の値のまま見せ、送る値は瞬間へ確定させます。
 *
 * 判定を通った値だけを渡します。ここでは読めない値を考えません。
 *
 * @param own - キャンペーン自身の項目として打たれている値
 * @param discount - 値引きとして打たれている値
 * @param scope - 範囲として選ばれている値
 * @param categoryName - 選ばれたカテゴリの名前
 * @returns 確認に要るもの一式
 */
export function confirmationOf(
  own: CampaignOwnValues,
  discount: CouponDiscountValues,
  scope: CouponScopeValues,
  categoryName: string,
): CampaignConfirmation {
  return {
    summary: [
      { term: "キャンペーンコード", detail: normalizeCampaignCode(own.code) },
      { term: "値引き", detail: discountDetail(discount) },
      { term: "値引きの対象", detail: scopeDetail(scope, categoryName) },
      {
        term: "配布期間",
        detail: `${readableWallClock(own.startsAt)} 〜 ${readableWallClock(own.endsAt)}`,
      },
      { term: "クーポンの有効期限", detail: readableWallClock(own.couponExpiresAt) },
      {
        term: "クーポンの利用開始",
        detail: own.usableFrom === "" ? "受け取った時点から" : readableWallClock(own.usableFrom),
      },
      {
        term: "上限",
        detail: `総 ${own.totalLimit} 枚・1 人 ${own.perUserLimit} 枚まで`,
      },
      {
        term: "最低購入額",
        detail: own.minPurchaseAmount === "" ? "なし" : `${own.minPurchaseAmount} ドル以上`,
      },
    ],
  };
}
