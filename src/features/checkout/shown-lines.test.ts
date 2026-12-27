import { describe, expect, it } from "vitest";

import type { CartLine } from "@/model/cart/cart";
import { toProductId } from "@/model/product/product";
import { changesSinceShown, encodeShownLines, type ShownLine, shownLinesOf } from "./shown-lines";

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

const SHOWN: ShownLine = { productId: FIRST_ID, unitPrice: "19.99", quantity: 2 };
const SECOND = lineOf({ productId: SECOND_ID, name: "2 つ目", unitPrice: "5.00", quantity: 1 });

describe("shownLinesOf", () => {
  // ----- 正常系 -----
  it("買えない明細だけを外し、残りは名前ごと順番を変えずに返す", () => {
    const changed = lineOf({ issues: ["priceIncreased"] });
    const blocked = lineOf({ issues: ["outOfStock"] });

    expect(shownLinesOf([SECOND, blocked, changed])).toStrictEqual([SECOND, changed]);
  });
});

describe("encodeShownLines", () => {
  // ----- 正常系 -----
  it("商品と単価と数量だけを、読み戻せる文字列にする", () => {
    expect(JSON.parse(encodeShownLines([lineOf()]))).toStrictEqual([SHOWN]);
  });

  it("値が変わっただけの明細は載せ、買えない明細は載せない", () => {
    const encoded = encodeShownLines([
      lineOf({ issues: ["priceIncreased"] }),
      lineOf({ productId: SECOND_ID, issues: ["outOfStock"] }),
    ]);

    expect(JSON.parse(encoded)).toStrictEqual([SHOWN]);
  });

  it("単価を読めなかった明細も、読めなかったまま載せる", () => {
    expect(JSON.parse(encodeShownLines([lineOf({ unitPrice: null })]))).toStrictEqual([
      { ...SHOWN, unitPrice: null },
    ]);
  });
});

describe("changesSinceShown", () => {
  // ----- 正常系 -----
  it("商品と単価と数量が同じなら、並び順や名前が違っても違いは無い", () => {
    const shown = [SHOWN, { productId: SECOND_ID, unitPrice: "5.00", quantity: 1 }];

    expect(changesSinceShown(shown, [SECOND, lineOf({ name: "別の名前" })])).toEqual([]);
  });

  it("単価が違う明細は、前と今の条件を返す", () => {
    expect(changesSinceShown([SHOWN], [lineOf({ unitPrice: "24.99" })])).toStrictEqual([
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
    expect(changesSinceShown([SHOWN], [lineOf({ quantity: 3 })])).toStrictEqual([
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
    expect(changesSinceShown([SHOWN], [lineOf({ issues: ["outOfStock"] })])).toStrictEqual([
      { kind: "unavailable", productId: FIRST_ID, name: "1 つ目" },
    ]);
  });

  it("見せた明細がカートに無ければ、無くなったと返す", () => {
    expect(changesSinceShown([SHOWN], [])).toStrictEqual([
      { kind: "removed", productId: FIRST_ID, name: null },
    ]);
  });

  it("見せていない明細が購入に載るなら、加わったと返す", () => {
    expect(changesSinceShown([SHOWN], [lineOf(), SECOND])).toStrictEqual([
      {
        kind: "added",
        productId: SECOND_ID,
        name: "2 つ目",
        after: { unitPrice: "5.00", quantity: 1 },
      },
    ]);
  });

  it("商品だけが入れ替わっていたら、単価と数量が同じでも、無くなったものと加わったものとして返す", () => {
    const swapped = lineOf({ productId: SECOND_ID, name: "2 つ目" });

    expect(changesSinceShown([{ ...SHOWN, name: "1 つ目" }], [swapped])).toStrictEqual([
      { kind: "removed", productId: FIRST_ID, name: "1 つ目" },
      {
        kind: "added",
        productId: SECOND_ID,
        name: "2 つ目",
        after: { unitPrice: "19.99", quantity: 2 },
      },
    ]);
  });

  it("単価の書き方だけが違っていても、違いとして返す", () => {
    expect(
      changesSinceShown([{ ...SHOWN, unitPrice: "10.0" }], [lineOf({ unitPrice: "10.00" })]),
    ).toStrictEqual([
      {
        kind: "changed",
        productId: FIRST_ID,
        name: "1 つ目",
        before: { unitPrice: "10.0", quantity: 2 },
        after: { unitPrice: "10.00", quantity: 2 },
      },
    ]);
  });

  it("見せていない明細が買えないものなら、違いに数えない", () => {
    const blocked = { ...SECOND, issues: ["outOfStock"] } satisfies CartLine;

    expect(changesSinceShown([SHOWN], [lineOf(), blocked])).toEqual([]);
  });

  it.each([
    {
      label: "いまの名前が読めれば、見せたときの名前より優先する",
      now: "今の名前",
      name: "今の名前",
    },
    { label: "いまの名前が読めなければ、見せたときの名前を使う", now: null, name: "前の名前" },
  ])("$label", ({ now, name }) => {
    const current = lineOf({ name: now, issues: ["outOfStock"] });

    expect(changesSinceShown([{ ...SHOWN, name: "前の名前" }], [current])).toStrictEqual([
      { kind: "unavailable", productId: FIRST_ID, name },
    ]);
  });

  it("無くなった明細は、見せたときの名前で返す", () => {
    expect(changesSinceShown([{ ...SHOWN, name: "前の名前" }], [])).toStrictEqual([
      { kind: "removed", productId: FIRST_ID, name: "前の名前" },
    ]);
  });

  it("種類の違う変化が重なっても、それぞれを 1 件ずつ、見せた順、加わったものの順に返す", () => {
    const thirdId = toProductId("0195f0c2-0000-7000-8000-000000000003");
    const fourthId = toProductId("0195f0c2-0000-7000-8000-000000000004");
    const shown = [SHOWN, { ...SHOWN, productId: thirdId }, { ...SHOWN, productId: fourthId }];
    const current = [
      SECOND,
      lineOf({ productId: fourthId, issues: ["outOfStock"] }),
      lineOf({ unitPrice: "24.99", quantity: 3 }),
    ];

    expect(
      changesSinceShown(shown, current).map(({ kind, productId }) => [kind, productId]),
    ).toEqual([
      ["changed", FIRST_ID],
      ["removed", thirdId],
      ["unavailable", fourthId],
      ["added", SECOND_ID],
    ]);
  });
});
