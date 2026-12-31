import { describe, expect, it } from "vitest";

import type { RecordContent } from "@/model/submission-record";

import {
  bulkIssueContentOf,
  bulkIssueLabelsOf,
  isReadableBulkIssue,
  isSameBulkIssue,
  parseBulkIssueContent,
  readBulkIssueDraft,
} from "./issue-content";

const CATEGORY_ID = "0195f0c2-0000-7000-9000-0000000000c1";
const FLAT = {
  discountKind: "flat",
  discountValue: "5.00",
  scopeKind: "all",
  expiresAt: "2030-12-31T23:00:00Z",
};
const RATE = { ...FLAT, discountKind: "rate", discountValue: "12.5", discountMaxAmount: "20" };
const CATEGORY = { ...FLAT, scopeKind: "category", scopeCategoryId: CATEGORY_ID };
const PRODUCT_ID = CATEGORY_ID.replace("c1", "d1");
const PRODUCT = { ...FLAT, scopeKind: "product", scopeProductId: PRODUCT_ID };

const form = (values: Readonly<Record<string, string>>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);

  return data;
};
const recorded = (values: Readonly<Record<string, string>>): RecordContent =>
  Object.entries(values);

describe("readBulkIssueDraft", () => {
  // ----- 正常系 -----
  it("送られた欄から、発行条件を読む", () => {
    expect(readBulkIssueDraft(form(RATE))).toEqual({
      ok: true,
      draft: {
        discount: { kind: "rate", value: "0.125", maxAmount: 2000 },
        scope: { kind: "all" },
        expiresAt: new Date("2030-12-31T23:00:00Z"),
      },
    });
  });

  // ----- 異常系 -----
  it("期限が無いかファイルなら、未入力の誤りとして返す", () => {
    const { expiresAt: _, ...rest } = FLAT;
    const missing = form(rest);
    const file = form(rest);
    file.set("expiresAt", new File([], "x"));

    for (const data of [missing, file]) {
      expect(readBulkIssueDraft(data)).toMatchObject({
        ok: false,
        errors: { expiresAt: expect.any(String) },
      });
    }
  });
});

describe("bulkIssueContentOf", () => {
  it("発行条件の項目だけを、空の項目、確認信号、キー、名前を除いて取り出す", () => {
    const data = form({
      ...FLAT,
      discountMaxAmount: "",
      confirmed: "bulk-issue-confirmed",
      idempotencyKey: "0195f0c2-0000-7000-9000-0000000000f1",
      scopeName: "食品",
    });

    expect(Object.fromEntries(bulkIssueContentOf(data))).toEqual(FLAT);
  });
});

describe("bulkIssueLabelsOf", () => {
  // ----- 正常系 -----
  it("対象の名前だけを、対象の種類と ID に結び付けて取り出す", () => {
    expect(bulkIssueLabelsOf(form({ ...CATEGORY, scopeName: "食品" }))).toEqual([
      [`category:${CATEGORY_ID}`, "食品"],
    ]);
    expect(bulkIssueLabelsOf(form({ ...PRODUCT, scopeName: "りんご" }))).toEqual([
      [`product:${PRODUCT_ID}`, "りんご"],
    ]);
  });

  it("名前が無いか空なら、何も取り出さない", () => {
    expect(bulkIssueLabelsOf(form(FLAT))).toEqual([]);
    expect(bulkIssueLabelsOf(form({ ...CATEGORY, scopeName: "" }))).toEqual([]);
  });

  // ----- 異常系 -----
  it("上限を超える名前は、縮めて取り出す", () => {
    const [[, name] = ["", ""]] = bulkIssueLabelsOf(form({ scopeName: "x".repeat(500) }));

    expect(name).toMatch(/^x+…$/);
    expect(name.length).toBeLessThan(120);
  });
});

describe("parseBulkIssueContent", () => {
  // ----- 正常系 -----
  it("記録した項目から、送ったときと同じ発行条件を読む", () => {
    const sent = readBulkIssueDraft(form(CATEGORY));

    expect(sent.ok).toBe(true);
    expect(parseBulkIssueContent(bulkIssueContentOf(form(CATEGORY)))).toEqual(
      sent.ok && sent.draft,
    );
  });

  // ----- 異常系 -----
  it("発行条件として読めなければ null を返す", () => {
    expect(parseBulkIssueContent(recorded({ ...FLAT, expiresAt: "" }))).toBeNull();
  });
});

describe("isReadableBulkIssue", () => {
  it("発行条件として読めるかを返す", () => {
    expect(isReadableBulkIssue(recorded(FLAT))).toBe(true);
    expect(isReadableBulkIssue(recorded({ ...FLAT, discountKind: "broken" }))).toBe(false);
  });
});

describe("isSameBulkIssue", () => {
  // ----- 正常系 -----
  it.each([
    ["定額の書き方", FLAT, { ...FLAT, discountValue: "5" }],
    ["定率の書き方", RATE, { ...RATE, discountValue: "12.50" }],
    ["上限額の書き方", RATE, { ...RATE, discountMaxAmount: "20.00" }],
    ["期限の書き方", FLAT, { ...FLAT, expiresAt: "2030-12-31T23:00:00.000Z" }],
  ])("%sが違っても、同じ発行条件とみなす", (_, before, after) => {
    expect(isSameBulkIssue(recorded(before), recorded(after))).toBe(true);
  });

  it("項目の順が違っても、同じ発行条件とみなす", () => {
    expect(isSameBulkIssue(recorded(CATEGORY), recorded(CATEGORY).toReversed())).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    ["値引きの額", FLAT, { ...FLAT, discountValue: "50" }],
    ["値引きの率", RATE, { ...RATE, discountValue: "12" }],
    ["値引きの種類", RATE, { ...RATE, discountKind: "flat" }],
    ["上限額", RATE, { ...RATE, discountMaxAmount: "21" }],
    ["上限の有無", RATE, { ...RATE, discountMaxAmount: "" }],
    ["対象の種類", CATEGORY, FLAT],
    ["カテゴリの ID", CATEGORY, { ...CATEGORY, scopeCategoryId: CATEGORY_ID.replace("c1", "c2") }],
    ["商品の ID", PRODUCT, { ...PRODUCT, scopeProductId: PRODUCT_ID.replace("d1", "d2") }],
    ["同じ ID の対象の種類", CATEGORY, { ...PRODUCT, scopeProductId: CATEGORY_ID }],
    ["期限", FLAT, { ...FLAT, expiresAt: "2030-12-31T23:01:00Z" }],
  ])("%sが違えば、違う発行条件とする", (_, before, after) => {
    expect([before, after].map(recorded).map(isReadableBulkIssue)).toEqual([true, true]);
    expect(isSameBulkIssue(recorded(before), recorded(after))).toBe(false);
  });

  it("読めない内容は、同じとみなさない", () => {
    expect(isSameBulkIssue(recorded(FLAT), [])).toBe(false);
    expect(isSameBulkIssue([], [])).toBe(false);
  });
});
