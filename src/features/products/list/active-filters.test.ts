import { describe, expect, it } from "vitest";

import {
  FILTER_KEY,
  type ProductListSelection,
  toProductListHref,
} from "../facade/list-url/list-url";
import { toActiveFilters } from "./active-filters";
import type { FilterOption } from "./query";

const CATEGORIES: readonly FilterOption[] = [
  { value: "10", label: "オーディオ" },
  { value: "20", label: "ウェアラブル" },
];

/**
 * 条件の一覧を、外した先の URL にして返す。
 *
 * @param selection - いま効いている条件。
 * @returns 外し方を URL に置き換えた一覧。
 */
function listFilters(selection: ProductListSelection) {
  return toActiveFilters(CATEGORIES, selection).map(({ remove, ...filter }) => ({
    ...filter,
    removeHref: toProductListHref(remove(selection)),
  }));
}

describe("toActiveFilters", () => {
  // ----- 正常系 -----
  it("分類を選んだ表示名で出す", () => {
    expect(listFilters({ [FILTER_KEY.CATEGORY]: "10" })).toEqual([
      { key: "categoryCodes:10", label: "カテゴリ", value: "オーディオ", removeHref: "/products" },
    ]);
  });

  it("選んだ分類の数だけ並べ、外す先はその 1 つだけを落とす", () => {
    const filters = listFilters({ [FILTER_KEY.CATEGORY]: ["10", "20"] });

    expect(filters.map((filter) => filter.value)).toEqual(["オーディオ", "ウェアラブル"]);
    expect(filters[0]?.removeHref).toBe("/products?categoryCodes=20");
  });

  it("価格を下限と上限で 1 つにまとめ、外す先は両方を落とす", () => {
    expect(
      listFilters({
        [FILTER_KEY.MIN_PRICE]: "25",
        [FILTER_KEY.MAX_PRICE]: "250",
      }),
    ).toEqual([
      { key: "minPrice", label: "価格", value: "$25.00 〜 $250.00", removeHref: "/products" },
    ]);
  });

  it("片側だけの価格は、もう片方を指定なしとして出す", () => {
    expect(listFilters({ [FILTER_KEY.MIN_PRICE]: "50" })[0]?.value).toBe("$50.00 〜 上限なし");
  });

  it("在庫状況を選んだ表示名で出す", () => {
    expect(listFilters({ [FILTER_KEY.MIN_QUANTITY]: "1" })).toEqual([
      { key: "minQuantity", label: "在庫状況", value: "在庫あり", removeHref: "/products" },
    ]);
  });

  it("在庫なしを選んだ表示名で出し、外す先は在庫数の両端を落とす", () => {
    expect(
      listFilters({
        [FILTER_KEY.MAX_QUANTITY]: "0",
        [FILTER_KEY.KEYWORD]: "鞄",
      })[0],
    ).toEqual({
      key: "minQuantity",
      label: "在庫状況",
      value: "在庫なし",
      removeHref: "/products?keyword=%E9%9E%84",
    });
  });

  it("キーワードをそのままの値で出す", () => {
    expect(listFilters({ [FILTER_KEY.KEYWORD]: "鞄" })).toEqual([
      { key: "keyword", label: "キーワード", value: "鞄", removeHref: "/products" },
    ]);
  });

  it("効いている条件が無ければ空で返す", () => {
    expect(listFilters({})).toEqual([]);
  });

  it("並び替えを条件として並べない", () => {
    expect(listFilters({ [FILTER_KEY.SORT]: "publishedAt" })).toEqual([]);
  });

  it("外す先に、他の条件は残す", () => {
    expect(
      listFilters({
        [FILTER_KEY.CATEGORY]: "10",
        [FILTER_KEY.KEYWORD]: "鞄",
      })[0]?.removeHref,
    ).toBe("/products?keyword=%E9%9E%84");
  });

  it("目盛りに無い価格も、効いている値のまま並べ、外す先は両方を落とす", () => {
    expect(
      listFilters({
        [FILTER_KEY.MIN_PRICE]: "37",
        [FILTER_KEY.KEYWORD]: "鞄",
      })[0],
    ).toEqual({
      key: "minPrice",
      label: "価格",
      value: "$37.00 〜 上限なし",
      removeHref: "/products?keyword=%E9%9E%84",
    });
  });

  it("3 つの選択肢のどれにも当たらない在庫数の範囲も、数のまま並べ、外す先は両方を落とす", () => {
    expect(
      listFilters({
        [FILTER_KEY.MIN_QUANTITY]: "5",
        [FILTER_KEY.MAX_QUANTITY]: "10",
      }),
    ).toEqual([{ key: "minQuantity", label: "在庫数", value: "5 〜 10", removeHref: "/products" }]);
  });

  // ----- 異常系 -----
  it("選択肢に無い分類を飛ばす", () => {
    expect(listFilters({ [FILTER_KEY.CATEGORY]: "unknown" })).toEqual([]);
  });

  it("複数回現れたキーワードは単一として読めないため並べない", () => {
    expect(listFilters({ [FILTER_KEY.KEYWORD]: ["鞄", "靴"] })).toEqual([]);
  });

  it.each([
    ["キーワード", { [FILTER_KEY.KEYWORD]: "bag" }, { [FILTER_KEY.KEYWORD]: "shoe" }],
    ["価格", { [FILTER_KEY.MIN_PRICE]: "25" }, { [FILTER_KEY.MIN_PRICE]: "50" }],
    [
      "価格の片側だけ",
      { [FILTER_KEY.MIN_PRICE]: "25" },
      { [FILTER_KEY.MIN_PRICE]: "25", [FILTER_KEY.MAX_PRICE]: "250" },
    ],
    ["在庫状況", { [FILTER_KEY.MIN_QUANTITY]: "1" }, { [FILTER_KEY.MAX_QUANTITY]: "0" }],
    ["在庫数の下限", { [FILTER_KEY.MIN_QUANTITY]: "1" }, { [FILTER_KEY.MIN_QUANTITY]: "5" }],
    [
      "在庫数の上限",
      { [FILTER_KEY.MIN_QUANTITY]: "5", [FILTER_KEY.MAX_QUANTITY]: "10" },
      { [FILTER_KEY.MIN_QUANTITY]: "5", [FILTER_KEY.MAX_QUANTITY]: "20" },
    ],
  ])("%s が既に別の値へ変わっていれば、外さない", (_name, shown, changed) => {
    const [filter] = toActiveFilters(CATEGORIES, shown);

    expect(filter?.remove(changed)).toEqual(changed);
  });

  it("分類を外すとき、後から選んだ分類は残す", () => {
    const [filter] = toActiveFilters(CATEGORIES, { [FILTER_KEY.CATEGORY]: ["10"] });

    expect(filter?.remove({ [FILTER_KEY.CATEGORY]: ["10", "20"] })).toEqual({
      [FILTER_KEY.CATEGORY]: ["20"],
    });
  });

  it.each([
    [
      "分類",
      { [FILTER_KEY.CATEGORY]: ["10", "20"] },
      { [FILTER_KEY.CATEGORY]: ["10"], [FILTER_KEY.SORT]: "publishedAt" },
      "/products?sort=publishedAt",
    ],
    [
      "価格",
      { [FILTER_KEY.MIN_PRICE]: "25" },
      { [FILTER_KEY.MIN_PRICE]: "25", [FILTER_KEY.KEYWORD]: "bag" },
      "/products?keyword=bag",
    ],
    [
      "在庫状況",
      { [FILTER_KEY.MIN_QUANTITY]: "1" },
      { [FILTER_KEY.MIN_QUANTITY]: "1", [FILTER_KEY.KEYWORD]: "bag" },
      "/products?keyword=bag",
    ],
  ])("%s を外すとき、後から変わった条件は残す", (_name, shown, changed, href) => {
    const [filter] = toActiveFilters(CATEGORIES, shown);

    expect(toProductListHref(filter?.remove(changed) ?? {})).toBe(href);
  });
});
