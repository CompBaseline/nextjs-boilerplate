import type { Cart } from "@/model/cart/cart";

import { hasBlockingIssue } from "@/model/cart/issue-notice";

/**
 * 購入手続きへ進めるか。
 *
 * @remarks
 * 今買える明細が 1 つでもあれば進めます。値が変わっただけの明細は、小計に含まれなくても買えます。
 *
 * **判定をここに 1 つだけ置くのは、進める / 進めないの見せ方が器ごとに違うためです**。脇の領域では
 * 小さなボタン、全画面では理由を添えた大きなボタンになりますが、進めるかどうかの規則は 1 つです。
 *
 * @param cart - 判定するカート
 * @returns 今買える明細が 1 つでもあれば true
 */
export function canCheckout(cart: Cart): boolean {
  return cart.lines.some((line) => !hasBlockingIssue(line));
}
