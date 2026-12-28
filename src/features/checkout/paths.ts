import { CHECKOUT_PATH } from "./facade/paths/paths";

/** 購入が成立したことを伝える画面。 */
const CHECKOUT_COMPLETE_PATH = `${CHECKOUT_PATH}/complete`;

/** 成立した購入を指す検索条件の名前。 */
export const PURCHASE_PARAM = "purchase";

/** 成立の証拠を載せる検索条件の名前。完了画面が、見せたことを記録するために使う。 */
export const COMPLETION_PROOF_PARAM = "proof";

/**
 * 成立した購入の完了画面を指す。
 *
 * @remarks
 * 購入を URL に載せるのは、確定の送信と完了の表示を別の遷移に分けるためです
 * （[機能要件](../../../docs/spec/route/shop/checkout/complete/page.function.md#the-url-points-to-the-purchase-shown)）。
 *
 * @param purchaseCode - 購入コード。利用者へ注文番号として見せている値
 * @param proof - 成立の証拠
 * @returns 完了画面の URL。
 */
export function purchaseCompletePath(purchaseCode: string, proof: string): string {
  const conditions = new URLSearchParams({
    [PURCHASE_PARAM]: purchaseCode,
    [COMPLETION_PROOF_PARAM]: proof,
  });

  return `${CHECKOUT_COMPLETE_PATH}?${conditions}`;
}
