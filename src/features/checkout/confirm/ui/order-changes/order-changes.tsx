import { formatDecimalMoney } from "@/model/money";
import type { ProductId } from "@/model/product/product";
import type { LineChange, LineTerms } from "../../../shown-lines";

/** {@link OrderChanges} の props。 */
export type OrderChangesProps = {
  /** 画面で見せた内容との違い。 */
  changes: readonly LineChange[];
  /** 送信したときに画面が見せていた商品の名前。いまのカートから名前を引けない明細に使う。 */
  shownNames: ReadonlyMap<ProductId, string>;
};

const UNKNOWN_NAME = "名前を表示できない商品";

/**
 * 単価を、画面に出す文字列にする。
 *
 * @param terms - 単価を持つ条件
 * @returns 通貨記号つきの金額。単価が無ければ「金額不明」
 */
function priceText(terms: LineTerms): string {
  return terms.unitPrice === null ? "金額不明" : formatDecimalMoney(terms.unitPrice);
}

/**
 * 違い 1 件を、画面に出す 1 文にする。
 *
 * @param change - 画面で見せた内容との違い
 * @returns 商品の名前を含まない文言
 */
function changeText(change: LineChange): string {
  switch (change.kind) {
    case "changed":
      return [
        change.before.unitPrice === change.after.unitPrice
          ? null
          : `${priceText(change.before)} → ${priceText(change.after)}`,
        change.before.quantity === change.after.quantity
          ? null
          : `${change.before.quantity} 個 → ${change.after.quantity} 個`,
      ]
        .filter((text) => text !== null)
        .join("、");
    case "added":
      return `注文に加わりました（${priceText(change.after)}、${change.after.quantity} 個）`;
    case "unavailable":
      return "購入できなくなりました";
    case "removed":
      return "カートから無くなりました";
  }
}

/** 画面で見せた内容との違いを、明細ごとに並べる。 */
export function OrderChanges({ changes, shownNames }: OrderChangesProps) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {changes.map((change) => {
        const current = change.kind === "removed" ? null : change.name;
        const name = current ?? shownNames.get(change.productId) ?? UNKNOWN_NAME;

        return <li key={change.productId}>{`${name}: ${changeText(change)}`}</li>;
      })}
    </ul>
  );
}
