import { describe, expect, it } from "vitest";

import { toProductId } from "@/model/product/product";
import { EARPHONE_LINE } from "./checkout.fixture";
import { parseShownLines } from "./parse-shown-lines";
import { encodeShownLines, type ShownLine } from "./shown-lines";

const FIRST_ID = toProductId("0195f0c2-0000-7000-8000-000000000001");
const SECOND_ID = toProductId("0195f0c2-0000-7000-8000-000000000002");
const SHOWN: ShownLine = { productId: FIRST_ID, unitPrice: "19.99", quantity: 2 };

describe("parseShownLines", () => {
  // ----- 正常系 -----
  it("画面が載せた文字列から、商品と単価と数量を読む", () => {
    const encoded = encodeShownLines([
      { ...EARPHONE_LINE, unitPrice: null },
      { ...EARPHONE_LINE, productId: SECOND_ID, unitPrice: "5.00", quantity: 1 },
    ]);

    expect(parseShownLines(encoded)).toStrictEqual([
      { productId: EARPHONE_LINE.productId, unitPrice: null, quantity: EARPHONE_LINE.quantity },
      { productId: SECOND_ID, unitPrice: "5.00", quantity: 1 },
    ]);
  });

  it("明細が 1 つも無い一覧は、空の一覧として読む", () => {
    expect(parseShownLines("[]")).toStrictEqual([]);
  });

  it("40 文字ちょうどの単価は、そのまま読む", () => {
    const line = { ...SHOWN, unitPrice: "1".repeat(40) };

    expect(parseShownLines(JSON.stringify([line]))).toStrictEqual([line]);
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
    { label: "単価が 41 文字", value: JSON.stringify([{ ...SHOWN, unitPrice: "1".repeat(41) }]) },
    { label: "単価が欠けている", value: JSON.stringify([{ productId: FIRST_ID, quantity: 2 }]) },
    { label: "数量が 0", value: JSON.stringify([{ ...SHOWN, quantity: 0 }]) },
    { label: "数量が整数ではない", value: JSON.stringify([{ ...SHOWN, quantity: 1.5 }]) },
    { label: "知らない項目がある", value: JSON.stringify([{ ...SHOWN, name: "1 つ目" }]) },
    { label: "同じ商品が 2 回ある", value: JSON.stringify([SHOWN, { ...SHOWN, quantity: 1 }]) },
  ])("$label ときは null を返す", ({ value }) => {
    expect(parseShownLines(value)).toBeNull();
  });
});
