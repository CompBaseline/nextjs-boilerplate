import { describe, expect, it } from "vitest";

import { campaignContentOf, campaignValuesOf } from "./campaign-content";
import {
  FILLED_DISCOUNT_VALUES,
  FILLED_OWN_VALUES,
  FILLED_SCOPE_VALUES,
} from "./campaign-new.fixture";
import { CAMPAIGN_FORM_NAMES } from "./form-names";

const FILLED = {
  own: FILLED_OWN_VALUES,
  discount: FILLED_DISCOUNT_VALUES,
  scope: FILLED_SCOPE_VALUES,
};

const FLAT_DISCOUNT = { kind: "flat", value: "5", maxAmount: "20" } as const;
const SCOPE = {
  kind: "all",
  categoryId: "5dd52d84-78eb-4a52-ba0b-2e11c95c2af2",
  productId: "0f4b2f2e-6a3f-4c4a-9e6e-2b1d8f2a1b11",
  productName: "ワイヤレスイヤホン",
} as const;

describe("campaignContentOf", () => {
  // ----- 正常系 -----
  it("定額・全体のときは、種別に応じて要る項目だけを決まった順で並べる", () => {
    expect(
      campaignContentOf({ own: FILLED_OWN_VALUES, discount: FLAT_DISCOUNT, scope: SCOPE }),
    ).toStrictEqual([
      ["code", "WELCOME-2026"],
      ["startsAt", "2026-09-30T15:00:00.000Z"],
      ["endsAt", "2026-11-30T14:59:00.000Z"],
      ["couponExpiresAt", "2026-12-31T14:59:00.000Z"],
      ["usableFrom", ""],
      ["totalLimit", "1000"],
      ["perUserLimit", "1"],
      ["minPurchaseAmount", "50"],
      ["discountKind", "flat"],
      ["discountValue", "5"],
      ["scopeKind", "all"],
    ]);
  });

  it.each([
    {
      name: "定率のときは、上限額",
      discount: { ...FLAT_DISCOUNT, kind: "rate" } as const,
      scope: SCOPE,
      added: [["discountMaxAmount", "20"]],
    },
    {
      name: "カテゴリに絞るときは、カテゴリ",
      discount: FLAT_DISCOUNT,
      scope: { ...SCOPE, kind: "category" } as const,
      added: [["scopeCategoryId", SCOPE.categoryId]],
    },
    {
      name: "商品に絞るときは、商品と、その名前",
      discount: FLAT_DISCOUNT,
      scope: { ...SCOPE, kind: "product" } as const,
      added: [
        ["scopeProductId", SCOPE.productId],
        ["scopeProductName", SCOPE.productName],
      ],
    },
  ])("$nameだけを足す", ({ discount, scope, added }) => {
    const optional = new Set([
      "discountMaxAmount",
      "scopeCategoryId",
      "scopeProductId",
      "scopeProductName",
    ]);
    const content = campaignContentOf({ own: FILLED_OWN_VALUES, discount, scope });

    expect(content.filter(([name]) => optional.has(name))).toStrictEqual(added);
  });

  it("コードは前後の空白を除いて大文字に、日時は瞬間の文字列にする", () => {
    const content = campaignContentOf({
      ...FILLED,
      own: { ...FILLED_OWN_VALUES, code: " welcome-2026 " },
    });

    expect(content).toContainEqual([CAMPAIGN_FORM_NAMES.code, "WELCOME-2026"]);
    expect(content).toContainEqual([CAMPAIGN_FORM_NAMES.startsAt, "2026-09-30T15:00:00.000Z"]);
  });

  it("数の先頭の 0 を除き、小数の桁は変えない", () => {
    const values = campaignValuesOf(
      campaignContentOf({
        own: {
          ...FILLED_OWN_VALUES,
          totalLimit: "0100",
          perUserLimit: "01",
          minPurchaseAmount: "0.50",
        },
        discount: { kind: "rate", value: "015", maxAmount: "0020.10" },
        scope: FILLED_SCOPE_VALUES,
      }),
    );

    expect(values.own).toMatchObject({
      totalLimit: "100",
      perUserLimit: "1",
      minPurchaseAmount: "0.50",
    });
    expect(values.discount).toMatchObject({ value: "15", maxAmount: "20.10" });
  });
});

describe("campaignValuesOf", () => {
  // ----- 正常系 -----
  it("送った内容から、欄の値を元に戻す", () => {
    expect(campaignValuesOf(campaignContentOf(FILLED))).toStrictEqual({
      ...FILLED,
      own: { ...FILLED_OWN_VALUES, code: "WELCOME-2026" },
    });
  });

  it("商品で絞ったときは、選んだ商品の名前も戻す", () => {
    const scope = {
      kind: "product",
      categoryId: "",
      productId: "0f4b2f2e-6a3f-4c4a-9e6e-2b1d8f2a1b11",
      productName: "ワイヤレスイヤホン",
    } as const;

    expect(campaignValuesOf(campaignContentOf({ ...FILLED, scope })).scope).toStrictEqual(scope);
  });

  // ----- 異常系 -----
  it("内容が空なら、どの欄も空にする", () => {
    const { own, scope } = campaignValuesOf([]);

    expect(new Set(Object.values(own))).toStrictEqual(new Set([""]));
    expect(scope.productName).toBe("");
  });
});
