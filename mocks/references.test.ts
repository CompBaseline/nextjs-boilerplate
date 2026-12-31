import { describe, expect, it } from "vitest";

import { GetExchangeRatesResponse } from "@/adapters/gen/api/endpoints.zod";
import { formatReferenceAmount } from "@/model/money";

import { REFERENCE_PATCHES } from "./references";
import type { DrawFromEndpoint } from "./stable-responses";

// 実物と同じく、題材が名乗る分類の綴りをすべて含む。含まない一覧は「マスタに無い」側の検査で使う。
const CATEGORIES = [
  { id: "category-1", name: "家電" },
  { id: "category-2", name: "食品" },
  { id: "category-3", name: "衣類" },
  { id: "category-4", name: "書籍" },
  { id: "category-5", name: "日用品" },
];

const STATUSES = [
  { id: "status-1", name: "状態 1" },
  { id: "status-2", name: "状態 2" },
];

const PURCHASE_STATUSES = [
  { id: "purchase-status-1", code: 1, name: "未処理" },
  { id: "purchase-status-2", code: 2, name: "受付中" },
  { id: "purchase-status-3", code: 3, name: "確認中" },
];

/** マスタの口を引く相手。実物と同じく、名前で応答を返す。 */
const draw: DrawFromEndpoint = (name) => {
  if (name === "getGetProductCategoriesResponseMock") {
    return CATEGORIES;
  }

  if (name === "getGetProductStatusesResponseMock") {
    return STATUSES;
  }

  if (name === "getGetPurchaseStatusesResponseMock") {
    return PURCHASE_STATUSES;
  }

  if (name === "getGetCartsMeResponseMock") {
    return {
      items: [cartLine("cart-1", 0), cartLine("cart-2", 0)],
      subtotalAmount: 1_234_567,
    };
  }

  throw new Error(`知らない口です: ${name}`);
};

/** 契約から生成した商品 1 件のうち、参照の項目だけを持つ形。 */
function product(id: string) {
  return {
    id,
    name: "生成された商品名",
    category: { id: "生成された分類の識別子", name: "生成された分類" },
    status: { id: "生成された状態の識別子", name: "生成された状態" },
  };
}

/** 契約から生成したカートの明細 1 件のうち、揃える項目だけを持つ形。 */
function cartLine(productId: string, quantity: number) {
  return {
    productId,
    productName: null,
    quantity,
    unitPrice: null,
    issues: ["outOfStock", "insufficientStock", "priceIncreased"],
    availableQuantity: 70,
  };
}

/** 契約から生成した購入 1 件のうち、参照の項目だけを持つ形。 */
function purchase(code: string) {
  return {
    code,
    status: { id: "生成された状態の識別子", code: 1_234_567, name: "生成された状態" },
  };
}

/** 表から 1 件の差し替えを引く。宣言が消えていれば落ちる。 */
function patchOf(name: string) {
  const patch = REFERENCE_PATCHES.get(name);

  if (patch === undefined) {
    throw new Error(`表に宣言がありません: ${name}`);
  }

  return patch;
}

/** 為替換算の応答を、画面と同じ形の要求で引く。 */
function exchange(query: Readonly<Record<string, string>>) {
  const url = `https://api.test/v1/exchange-rates?${new URLSearchParams(query)}`;
  const generated = {
    base: "生成された通貨",
    quote: "生成された通貨",
    original: "19.99",
    converted: "-19.99",
    referenceAmount: {
      currency: "生成された通貨",
      amount: 1,
      rate: "1",
      rateDate: "生成された日付",
    },
  };

  return GetExchangeRatesResponse.parse(
    patchOf("getGetExchangeRatesResponseMock")(generated, draw, new Request(url)),
  );
}

/** 契約から生成した候補 1 件のうち、揃える項目だけを持つ形。 */
function candidate(id: string) {
  return {
    coupon: {
      id,
      discount: { kind: "rate", value: "生成された率", maxAmount: 1_234_567 },
      scope: { kind: "product", targetId: "生成された商品の識別子" },
      expiresAt: "2025-01-01T00:00:00Z",
      usedAt: "2025-01-01T00:00:00Z",
      usableFrom: "2099-01-01T00:00:00Z",
      minPurchaseAmount: 1_234_567,
    },
    discountAmount: 1_234_567_890_123_456,
  };
}

const patchedCartCoupons = patchOf("getGetCartsMeCouponsResponseMock")(
  { coupons: Array.from({ length: 10 }, (_, index) => candidate(`coupon-${index}`)) },
  draw,
) as {
  coupons: readonly {
    coupon: {
      discount: unknown;
      scope: { kind: string; targetId: string | null };
      expiresAt: string;
      usedAt: unknown;
      usableFrom: unknown;
      minPurchaseAmount: unknown;
    };
    discountAmount: number;
  }[];
};

describe("REFERENCE_PATCHES", () => {
  // ----- 正常系 -----
  it("商品 1 件の分類と状態を、マスタの一覧に在るものへ揃える", () => {
    const patched = patchOf("getGetProductsDetailResponseMock")(product("p1"), draw) as {
      category: { id: string };
      status: { id: string };
    };

    expect(CATEGORIES.map((category) => category.id)).toContain(patched.category.id);
    expect(STATUSES.map((status) => status.id)).toContain(patched.status.id);
  });

  it("商品名と分類を噛み合う組にする", () => {
    const patched = patchOf("getGetProductsDetailResponseMock")(product("p1"), draw) as {
      name: string;
      category: unknown;
    };

    expect(patched.name).toBe("ドリップコーヒー 中煎り 200g");
    expect(patched.category).toEqual({ id: "category-2", name: "食品" });
  });

  it("参照の項目以外はそのまま残す", () => {
    const patched = patchOf("getGetProductsDetailResponseMock")(
      { ...product("p1"), price: "19.99" },
      draw,
    ) as { price: string };

    expect(patched.price).toBe("19.99");
  });

  it("同じ商品には同じ分類を選ぶ", () => {
    const patch = patchOf("getGetProductsDetailResponseMock");
    const first = patch(product("p1"), draw) as { category: { id: string } };
    const second = patch(product("p1"), draw) as { category: { id: string } };

    expect(first.category.id).toBe(second.category.id);
  });

  it("一覧の応答は商品ごとに揃える", () => {
    const patched = patchOf("getGetProductsResponseMock")(
      { products: [product("p1"), product("p2")], nextCursor: "next" },
      draw,
    ) as {
      products: readonly { id: string; category: { id: string } }[];
      nextCursor: string;
    };

    expect(patched.products.map(({ id, category }) => [id, category.id])).toEqual([
      ["p1", "category-2"],
      ["p2", "category-5"],
    ]);
    expect(patched.nextCursor).toBe("next");
  });

  it("在庫僅少の一覧も商品ごとに揃える", () => {
    const patched = patchOf("getGetProductsLowStockResponseMock")(
      { products: [product("p1"), product("p2")] },
      draw,
    ) as { products: readonly { id: string; status: { id: string } }[] };

    expect(patched.products.map((entry) => entry.id)).toEqual(["p1", "p2"]);
    for (const entry of patched.products) {
      expect(STATUSES.map((status) => status.id)).toContain(entry.status.id);
    }
  });

  it("書き込みの応答も同じ形で揃える", () => {
    for (const name of [
      "getPostProductsResponseMock",
      "getPatchProductsDetailResponseMock",
      "getPatchProductsStockResponseMock",
    ]) {
      const patched = patchOf(name)(product("p1"), draw) as { category: { id: string } };

      expect(CATEGORIES.map((category) => category.id)).toContain(patched.category.id);
    }
  });

  it("ランキングの商品名を題材の名前へ揃える", () => {
    for (const name of [
      "getGetProductsRankingQuantityResponseMock",
      "getGetProductsRankingAmountResponseMock",
    ]) {
      const patched = patchOf(name)(
        { rankings: [{ productId: "p1", name: "生成された商品名", soldQuantity: 3 }] },
        draw,
      ) as { rankings: readonly { name: string; soldQuantity: number }[] };

      expect(patched.rankings[0]?.name).not.toBe("生成された商品名");
      expect(patched.rankings[0]?.soldQuantity).toBe(3);
    }
  });

  it("状態の識別子が無い商品には、状態の先頭を選ぶ", () => {
    const patched = patchOf("getGetProductsDetailResponseMock")(
      { ...product("p1"), status: null },
      draw,
    ) as { status: unknown };

    expect(patched.status).toEqual(STATUSES[0]);
  });

  it("購入のステータスを、業務キーを持つ組へ揃える", () => {
    const patched = patchOf("getGetPurchasesDetailResponseMock")(purchase("c1"), draw) as {
      status: { code: number };
    };

    expect(PURCHASE_STATUSES.map((status) => status.code)).toContain(patched.status.code);
  });

  it("購入の明細が名乗る商品名を題材の名前へ揃える", () => {
    const patched = patchOf("getGetPurchasesDetailResponseMock")(
      {
        ...purchase("c1"),
        details: [{ productId: "p1", productName: "生成された商品名", quantity: 2 }],
      },
      draw,
    ) as { details: readonly { productName: string; quantity: number }[] };

    expect(patched.details[0]?.productName).not.toBe("生成された商品名");
    expect(patched.details[0]?.quantity).toBe(2);
  });

  it("商品名を持たない明細には商品名を足さない", () => {
    const patched = patchOf("getGetPurchasesDetailResponseMock")(
      { ...purchase("c1"), details: [{ productId: "p1", quantity: 2 }] },
      draw,
    ) as { details: unknown };

    expect(patched.details).toStrictEqual([{ productId: "p1", quantity: 2 }]);
  });

  it("値引き額と適用したクーポンを、値引きが立つときだけクーポンが入る組へ揃える", () => {
    const codes = Array.from({ length: 12 }, (_, index) => `c${index}`);
    const patched = codes.map(
      (code) =>
        patchOf("getGetPurchasesDetailResponseMock")(
          {
            ...purchase(code),
            subtotalAmount: 1_000,
            discountAmount: 1_234_567_890_123_456,
            appliedCoupon: null,
          },
          draw,
        ) as { discountAmount: number; appliedCoupon: unknown },
    );

    for (const entry of patched) {
      expect(entry.discountAmount > 0).toBe(entry.appliedCoupon !== null);
    }

    // 小計 $10.00 に対して、上限の無い 15% の切り捨て / なし / 定額 $5.00 / 上限 $1.00 の 10%。
    expect(patched.slice(0, 4).map((entry) => entry.discountAmount)).toEqual([150, 0, 500, 100]);

    expect(new Set(patched.map((entry) => entry.appliedCoupon === null)).size).toBe(2);
  });

  it("範囲を分類で絞るクーポンは、分類マスタに在る分類を指す", () => {
    const scopes = Array.from(
      { length: 12 },
      (_, index) =>
        (
          patchOf("getGetPurchasesDetailResponseMock")(
            {
              ...purchase(`c${index}`),
              subtotalAmount: 1_000,
              discountAmount: 0,
              appliedCoupon: null,
            },
            draw,
          ) as { appliedCoupon: { scope: { kind: string; targetId: string | null } } | null }
        ).appliedCoupon?.scope,
    );
    const categoryScopes = scopes.filter((scope) => scope?.kind === "category");

    expect(categoryScopes.length).toBeGreaterThan(0);
    for (const scope of categoryScopes) {
      expect(CATEGORIES.map((category) => category.id)).toContain(scope?.targetId);
    }
  });

  it("明細を持たない応答には明細を足さない", () => {
    const patched = patchOf("getPatchPurchasesPayResponseMock")(purchase("c1"), draw) as Record<
      string,
      unknown
    >;

    expect("details" in patched).toBe(false);
  });

  it("値引きを持たない応答には値引きもクーポンも足さない", () => {
    const patched = patchOf("getPatchPurchasesPayResponseMock")(purchase("c1"), draw) as Record<
      string,
      unknown
    >;

    expect("discountAmount" in patched).toBe(false);
    expect("appliedCoupon" in patched).toBe(false);
  });

  it("購入一覧は行ごとにステータスと代表商品名を揃える", () => {
    const patched = patchOf("getGetPurchasesResponseMock")(
      {
        items: [
          { code: "c1", totalAmount: 1_200, status: { id: "s0" } },
          { code: "c2", status: { id: "s1" } },
        ],
        nextCursor: null,
      },
      draw,
    );

    expect(patched).toEqual({
      items: [
        {
          code: "c1",
          totalAmount: 1_200,
          status: PURCHASE_STATUSES[1],
          firstItemName: "ランニングシューズ 軽量クッション",
        },
        { code: "c2", status: PURCHASE_STATUSES[2], firstItemName: "文庫本カバー 帆布" },
      ],
      nextCursor: null,
    });
  });

  it("ステータス別の内訳は同じステータスを 2 度出さない", () => {
    const patched = patchOf("getGetDashboardSummaryResponseMock")(
      { purchaseStatusCounts: [{ count: 1 }, { count: 2 }, { count: 3 }], salesCount: 6 },
      draw,
    ) as { purchaseStatusCounts: readonly { status: { code: number }; count: number }[] };

    const codes = patched.purchaseStatusCounts.map((entry) => entry.status.code);

    expect(new Set(codes).size).toBe(codes.length);
    expect(patched.purchaseStatusCounts.map((entry) => entry.count)).toEqual([1, 2, 3]);
  });

  it("ステータスの数を超える内訳の行は落とす", () => {
    const patched = patchOf("getGetDashboardSummaryResponseMock")(
      { purchaseStatusCounts: Array.from({ length: 12 }, (_, index) => ({ count: index })) },
      draw,
    ) as { purchaseStatusCounts: readonly { status: { code: number } }[] };

    const codes = patched.purchaseStatusCounts.map((entry) => entry.status.code);

    expect(codes).toHaveLength(PURCHASE_STATUSES.length);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("購入の集計の内訳も同じ形で揃える", () => {
    const patched = patchOf("getGetUsersMePurchasesSummaryResponseMock")(
      { statusBreakdown: [{ count: 1 }, { count: 2 }], totalCount: 3 },
      draw,
    ) as { statusBreakdown: readonly { status: { code: number } }[] };

    const codes = patched.statusBreakdown.map((entry) => entry.status.code);

    expect(new Set(codes).size).toBe(codes.length);
  });

  it("カートに使えるクーポンを、値引きの立つ組だけで、額面の重ならない候補として並べる", () => {
    // 小計 $39.98 に対して、定額 $5.00 / 上限 $1.00 の 10% / 上限の無い 15% の切り捨て。
    const { coupons } = patchedCartCoupons;

    expect(coupons.map((entry) => entry.discountAmount)).toEqual([500, 100, 599]);
    expect(new Set(coupons.map((entry) => JSON.stringify(entry.coupon.discount))).size).toBe(
      coupons.length,
    );
  });

  it("カートに使えるクーポンを、いま使える未使用のクーポンにする", () => {
    for (const { coupon } of patchedCartCoupons.coupons) {
      expect(Date.parse(coupon.expiresAt)).toBeGreaterThan(Date.parse("2026-01-01T00:00:00Z"));
      expect(coupon.usedAt).toBeNull();
      expect(coupon.usableFrom).toBeNull();
      expect(coupon.minPurchaseAmount).toBeNull();
    }
  });

  it("カートに使えるクーポンのうち範囲を分類で絞るものは、分類マスタに在る分類を指す", () => {
    const categoryScopes = patchedCartCoupons.coupons
      .map((entry) => entry.coupon.scope)
      .filter((scope) => scope.kind === "category");

    expect(categoryScopes.length).toBeGreaterThan(0);
    for (const scope of categoryScopes) {
      expect(CATEGORIES.map((category) => category.id)).toContain(scope.targetId);
    }
  });

  it("カートの明細を、買える明細と買えない明細が並ぶ組へ揃える", () => {
    const patched = patchOf("getGetCartsMeResponseMock")(
      {
        items: [
          cartLine("cart-1", 0),
          cartLine("cart-2", 4),
          cartLine("cart-3", 1),
          cartLine("cart-4", 1),
        ],
        subtotalAmount: 1_234_567,
      },
      draw,
    ) as {
      items: readonly {
        productName: string;
        quantity: number;
        unitPrice: string;
        issues: unknown[];
      }[];
      subtotalAmount: number;
    };

    expect(patched.items.map((line) => line.issues.length)).toEqual([0, 0, 1]);
    for (const line of patched.items) {
      expect(line.productName).not.toBeNull();
      expect(line.unitPrice).toBe("19.99");
      expect(line.quantity).toBeGreaterThan(0);
    }
  });

  it("識別子も数量も持たない明細は、題材の商品 1 個として揃える", () => {
    const patched = patchOf("getGetCartsMeResponseMock")({ items: [{}] }, draw) as {
      items: readonly { productName: unknown; quantity: number }[];
      subtotalAmount: number;
    };

    expect(patched.items).toHaveLength(1);
    expect(patched.items[0]).toMatchObject({ productName: "ワイヤレスイヤホン", quantity: 1 });
    expect(patched.subtotalAmount).toBe(1_999);
  });

  it("カートの小計を、買える明細の単価と数量から組む", () => {
    const patched = patchOf("getGetCartsMeResponseMock")(
      {
        items: [cartLine("cart-1", 0), cartLine("cart-2", 4), cartLine("cart-3", 1)],
        subtotalAmount: 1,
      },
      draw,
    ) as { subtotalAmount: number };

    // 数量は 1 と 2 に揃い、在庫の無い 3 件目は小計に入らない。
    expect(patched.subtotalAmount).toBe(1_999 * 1 + 1_999 * 2);
  });

  it("カートの明細を足し直した応答も同じ組へ揃える", () => {
    expect(REFERENCE_PATCHES.get("getPutCartsMeItemResponseMock")).toBe(
      REFERENCE_PATCHES.get("getGetCartsMeResponseMock"),
    );
  });

  it.each([
    ["39.98", "6016.990", 6017, "¥6,017"],
    ["6721.74", "1011621.870", 1_011_622, "¥1,011,622"],
    ["0.01", "1.505", 2, "¥2"],
    ["1", "150.5", 151, "¥151"],
    ["0.00", "0.000", 0, "¥0"],
  ])(
    "%s ドルの換算額を、レートを掛けて円に丸めた組で返す",
    (original, converted, amount, shown) => {
      const answer = exchange({ base: "USD", quote: "JPY", original, displayCurrency: "JPY" });
      const { referenceAmount } = answer;

      expect(answer).toMatchObject({ base: "USD", quote: "JPY", original, converted });
      expect(referenceAmount).toEqual({
        currency: "JPY",
        amount,
        rate: "150.5",
        rateDate: "2026-07-21",
      });
      if (referenceAmount === null) throw new Error("参考換算額がありません");
      expect(formatReferenceAmount(referenceAmount, "en-US")).toBe(shown);
    },
  );

  it("浮動小数点で表せない桁の金額も、誤差なく換算する", () => {
    const original = "12345678901234567890.123456789012345678";

    expect(exchange({ original }).converted).toBe("1858024674635802467463.5802467463580245390");
  });

  it("円の額を整数として正確に表せるところまで返し、超えたら参考換算額を持たない", () => {
    const amountOf = (original: string) =>
      exchange({ original, displayCurrency: "JPY" }).referenceAmount?.amount;

    expect(amountOf("59847834157744.12")).toBe(9_007_099_040_740_490);
    expect(amountOf("60000000000000.02")).toBeUndefined();
  });

  it("表示通貨の指定が無ければ、参考換算額を持たない", () => {
    expect(exchange({ original: "39.98" }).referenceAmount).toBeNull();
  });

  it("金額の無い要求と、要求を渡さない呼び方では、生成された金額を換算する", () => {
    const expected = { original: "19.99", converted: "3008.495", referenceAmount: null };

    expect(exchange({})).toMatchObject(expected);
    expect(patchOf("getGetExchangeRatesResponseMock")({ original: "19.99" }, draw)).toMatchObject(
      expected,
    );
  });

  // ----- 異常系 -----
  it.each(["getGetInquiriesMeMessagesResponseMock", "getGetInquiriesDetailMessagesResponseMock"])(
    "%s の履歴は、位置を 1 からの続き番号にして 1 ページに収める",
    (name) => {
      const patched = patchOf(name)(
        {
          inquiryId: "inquiry-1",
          messages: [
            { id: "m1", sequence: 900 },
            { id: "m2", sequence: 7 },
          ],
          nextAfterSequence: 12,
          streamCursor: 5,
        },
        draw,
      );

      expect(patched).toEqual({
        inquiryId: "inquiry-1",
        messages: [
          { id: "m1", sequence: 1 },
          { id: "m2", sequence: 2 },
        ],
        nextAfterSequence: null,
        streamCursor: 2,
      });
    },
  );

  it("換算元の金額を持たない為替換算の応答は落ちる", () => {
    expect(() => patchOf("getGetExchangeRatesResponseMock")({}, draw)).toThrow(
      "換算元の金額を読めません",
    );
  });

  it.each(["", "-1", "1.", ".5", "1e3", "一"])("契約が受け付けない金額 %j は落ちる", (original) => {
    expect(() => exchange({ original })).toThrow("換算元の金額を読めません");
  });

  it.each([
    { base: "EUR", quote: "JPY" },
    { base: "USD", quote: "EUR" },
  ])("レートを持たない通貨の組 $base → $quote は落ちる", (pair) => {
    expect(() => exchange({ ...pair, original: "1" })).toThrow("レートを持たない通貨の組です");
  });

  it("小計を持たない購入詳細は値引きを揃えられないので落ちる", () => {
    expect(() =>
      patchOf("getGetPurchasesDetailResponseMock")(
        { ...purchase("c1"), discountAmount: 0, appliedCoupon: null },
        draw,
      ),
    ).toThrow("購入の応答が小計を持ちません");
  });

  it("マスタの応答が一覧でなければ落ちる", () => {
    const patch = patchOf("getGetProductsDetailResponseMock");

    expect(() => patch(product("p1"), () => ({ unexpected: true }))).toThrow("一覧ではありません");
  });

  it("マスタの一覧が空なら落ちる", () => {
    const patch = patchOf("getGetProductsDetailResponseMock");

    expect(() =>
      patch(product("p1"), (name) =>
        name === "getGetProductStatusesResponseMock" ? [] : CATEGORIES,
      ),
    ).toThrow("空です");
  });

  it("題材が名乗る分類がマスタに無ければ落ちる", () => {
    const patch = patchOf("getGetProductsDetailResponseMock");

    expect(() =>
      patch(product("p1"), (name) =>
        name === "getGetProductStatusesResponseMock" ? STATUSES : [{ id: "c", name: "雑貨" }],
      ),
    ).toThrow("分類マスタに");
  });

  it.each([null, "商品", undefined])("商品の応答が object でなければ落ちる: %s", (response) => {
    expect(() => patchOf("getGetProductsDetailResponseMock")(response, draw)).toThrow(
      "object ではありません",
    );
  });

  it.each(["category", "status"])("参照の項目 %s が契約から消えていれば落ちる", (key) => {
    const entries = Object.entries(product("p1")).filter(([name]) => name !== key);

    expect(() =>
      patchOf("getGetProductsDetailResponseMock")(Object.fromEntries(entries), draw),
    ).toThrow("分類または状態を持ちません");
  });

  it("購入の応答からステータスが消えていれば落ちる", () => {
    expect(() => patchOf("getGetPurchasesDetailResponseMock")({ code: "c1" }, draw)).toThrow(
      "ステータスを持ちません",
    );
  });

  it("一覧の応答が object でなければ落ちる", () => {
    expect(() => patchOf("getGetProductsResponseMock")(null, draw)).toThrow(
      "object ではありません",
    );
  });

  it("一覧の応答が商品の配列を持たなければ落ちる", () => {
    expect(() => patchOf("getGetProductsResponseMock")({ nextCursor: null }, draw)).toThrow(
      "配列を持ちません",
    );
  });

  it("ランキングの応答が配列を持たなければ落ちる", () => {
    expect(() => patchOf("getGetProductsRankingAmountResponseMock")({}, draw)).toThrow(
      "配列を持ちません",
    );
  });

  it("内訳の応答が配列を持たなければ落ちる", () => {
    expect(() => patchOf("getGetDashboardSummaryResponseMock")({}, draw)).toThrow(
      "配列を持ちません",
    );
  });
});
