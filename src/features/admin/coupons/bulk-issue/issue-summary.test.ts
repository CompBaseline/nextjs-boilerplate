import { describe, expect, it } from "vitest";
import { type CouponScopeValues, EMPTY_COUPON_SCOPE_VALUES } from "../../coupon-scope";
import { bulkIssueConfirmationOf } from "./issue-summary";

const fieldsFor = (scope: Partial<CouponScopeValues>, categoryName: string) =>
  bulkIssueConfirmationOf(
    { expiresAt: "2030-12-31T23:00" },
    { kind: "flat", value: "5.00", maxAmount: "" },
    { ...EMPTY_COUPON_SCOPE_VALUES, ...scope },
    categoryName,
  ).fields;

describe("bulkIssueConfirmationOf", () => {
  it("表示する内容と送る値を同じ入力から作る", () => {
    const actual = bulkIssueConfirmationOf(
      { expiresAt: "2030-12-31T23:00" },
      { kind: "flat", value: "5.00", maxAmount: "" },
      { ...EMPTY_COUPON_SCOPE_VALUES, kind: "all" },
      "",
    );
    expect(actual.summary).toEqual([
      { term: "値引き", detail: "5.00 ドル引き" },
      { term: "値引きの対象", detail: "全商品" },
      { term: "入力した有効期限（端末の時間帯）", detail: "2030/12/31 23:00" },
    ]);
    expect(actual.fields).toContainEqual(["discountKind", "flat"]);
    expect(actual.fields).toContainEqual(["scopeKind", "all"]);
    expect(actual.fields.find(([name]) => name === "expiresAt")?.[1]).toBe(
      "2030-12-31T14:00:00.000Z",
    );
    expect(actual.fields.map(([name]) => name)).not.toContain("scopeName");
  });

  it.each([
    ["カテゴリ", { kind: "category", categoryId: "c" }, "食品", "食品"],
    ["商品", { kind: "product", productId: "p", productName: "りんご" }, "", "りんご"],
  ] as const)("%sを選んだら、画面に出ている名前も載せる", (_, scope, categoryName, name) => {
    expect(fieldsFor(scope, categoryName)).toContainEqual(["scopeName", name]);
  });

  it("名前が分からなければ、載せない", () => {
    const fields = fieldsFor({ kind: "category", categoryId: "c" }, "");

    expect(fields.map(([name]) => name)).not.toContain("scopeName");
  });

  it("長い名前は、縮めて載せる", () => {
    const fields = fieldsFor({ kind: "category", categoryId: "c" }, "x".repeat(500));

    expect(new Map(fields).get("scopeName")).toMatch(/^x{115}…$/);
  });
});
