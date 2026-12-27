import { describe, expect, it } from "vitest";

import type { Cart, CartLine } from "@/model/cart/cart";
import { toProductId } from "@/model/product/product";
import {
  changesSinceShown,
  encodeShownLines,
  parseShownLines,
  type ShownLine,
} from "./shown-lines";

const FIRST_ID = toProductId("0195f0c2-0000-7000-8000-000000000001");
const SECOND_ID = toProductId("0195f0c2-0000-7000-8000-000000000002");

function lineOf(overrides: Partial<CartLine> = {}): CartLine {
  return {
    productId: FIRST_ID,
    name: "1 つ目",
    imageUrl: null,
    unitPrice: "19.99",
    quantity: 2,
    issues: [],
    availableQuantity: null,
    ...overrides,
  };
}

function cartOf(...lines: readonly CartLine[]): Cart {
  return { lines, subtotalAmount: 0 };
}

const SHOWN: ShownLine = { productId: FIRST_ID, unitPrice: "19.99", quantity: 2 };
const SECOND = lineOf({ productId: SECOND_ID, name: "2 つ目", unitPrice: "5.00", quantity: 1 });

describe("encodeShownLines", () => {
  it("商品と単価と数量だけを、読み戻せる文字列にする", () => {
    expect(JSON.parse(encodeShownLines([lineOf()]))).toStrictEqual([SHOWN]);
  });

  it("値が変わっただけの明細は載せ、買えない明細は載せない", () => {
    const encoded = encodeShownLines([
      lineOf({ issues: ["priceIncreased"] }),
      lineOf({ productId: SECOND_ID, issues: ["outOfStock"] }),
    ]);

    expect(parseShownLines(encoded)).toStrictEqual([SHOWN]);
  });

  it("単価を読めなかった明細も、読めなかったまま載せる", () => {
    expect(parseShownLines(encodeShownLines([lineOf({ unitPrice: null })]))).toStrictEqual([
      { ...SHOWN, unitPrice: null },
    ]);
  });
});

describe("parseShownLines", () => {
  // ----- 正常系 -----
  it("明細が 1 つも無い一覧は、空の一覧として読む", () => {
    expect(parseShownLines("[]")).toStrictEqual([]);
  });

  // ----- 異常系 -----
  it.each([
    { label: "値が無い", value: null },
    { label: "ファイルで届く", value: new File(["[]"], "lines.json") },
    { label: "JSON ではない", value: "[" },
    { label: "一覧ではない", value: "{}" },
    { label: "商品の識別子ではない", value: JSON.stringify([{ ...SHOWN, productId: "absent" }]) },
    { label: "単価が数ではない", value: JSON.stringify([{ ...SHOWN, unitPrice: "$19.99" }]) },
    { label: "単価が負", value: JSON.stringify([{ ...SHOWN, unitPrice: "-1" }]) },
    { label: "単価が長すぎる", value: JSON.stringify([{ ...SHOWN, unitPrice: "1".repeat(41) }]) },
    { label: "単価が欠けている", value: JSON.stringify([{ productId: FIRST_ID, quantity: 2 }]) },
    { label: "数量が 0", value: JSON.stringify([{ ...SHOWN, quantity: 0 }]) },
    { label: "数量が整数ではない", value: JSON.stringify([{ ...SHOWN, quantity: 1.5 }]) },
    { label: "知らない項目がある", value: JSON.stringify([{ ...SHOWN, name: "1 つ目" }]) },
    { label: "同じ商品が 2 回ある", value: JSON.stringify([SHOWN, { ...SHOWN, quantity: 1 }]) },
  ])("$label ときは null を返す", ({ value }) => {
    expect(parseShownLines(value)).toBeNull();
  });
});

describe("changesSinceShown", () => {
  it("商品と単価と数量が同じなら、並び順や名前が違っても違いは無い", () => {
    const shown = [SHOWN, { productId: SECOND_ID, unitPrice: "5.00", quantity: 1 }];

    expect(changesSinceShown(shown, cartOf(SECOND, lineOf({ name: "別の名前" })))).toEqual([]);
  });

  it("単価が違う明細は、前と今の条件を返す", () => {
    expect(changesSinceShown([SHOWN], cartOf(lineOf({ unitPrice: "24.99" })))).toStrictEqual([
      {
        kind: "changed",
        productId: FIRST_ID,
        name: "1 つ目",
        before: { unitPrice: "19.99", quantity: 2 },
        after: { unitPrice: "24.99", quantity: 2 },
      },
    ]);
  });

  it("数量が違う明細は、前と今の条件を返す", () => {
    expect(changesSinceShown([SHOWN], cartOf(lineOf({ quantity: 3 })))).toStrictEqual([
      {
        kind: "changed",
        productId: FIRST_ID,
        name: "1 つ目",
        before: { unitPrice: "19.99", quantity: 2 },
        after: { unitPrice: "19.99", quantity: 3 },
      },
    ]);
  });

  it("見せた明細が買えなくなっていたら、単価や数量が同じでも買えないと返す", () => {
    expect(changesSinceShown([SHOWN], cartOf(lineOf({ issues: ["outOfStock"] })))).toStrictEqual([
      { kind: "unavailable", productId: FIRST_ID, name: "1 つ目" },
    ]);
  });

  it("見せた明細がカートに無ければ、無くなったと返す", () => {
    expect(changesSinceShown([SHOWN], cartOf())).toStrictEqual([
      { kind: "removed", productId: FIRST_ID },
    ]);
  });

  it("見せていない明細が購入に載るなら、加わったと返す", () => {
    expect(changesSinceShown([SHOWN], cartOf(lineOf(), SECOND))).toStrictEqual([
      {
        kind: "added",
        productId: SECOND_ID,
        name: "2 つ目",
        after: { unitPrice: "5.00", quantity: 1 },
      },
    ]);
  });

  it("見せていない明細が買えないものなら、違いに数えない", () => {
    const blocked = { ...SECOND, issues: ["outOfStock"] } satisfies CartLine;

    expect(changesSinceShown([SHOWN], cartOf(lineOf(), blocked))).toEqual([]);
  });
});
