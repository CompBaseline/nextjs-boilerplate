import { describe, expect, it } from "vitest";

import { PREVIOUS_CATEGORY_ID, PREVIOUS_TERMS } from "./recorded-bulk-issue.fixture";
import { bulkIssueTermsOf } from "./recorded-terms";

const PRODUCT_ID = "0195f0c2-0000-7000-9000-0000000000d1";
const SCOPE_FIELDS = new Set(["scopeKind", "scopeCategoryId"]);
const withoutScope = PREVIOUS_TERMS.content.filter(([name]) => !SCOPE_FIELDS.has(name));
const PRODUCT = [
  ...withoutScope,
  ["scopeKind", "product"],
  ["scopeProductId", PRODUCT_ID],
] as const;

describe("bulkIssueTermsOf", () => {
  // ----- 正常系 -----
  it("値引き、対象、日本時間の期限を、この順の行にする", () => {
    expect(bulkIssueTermsOf(PREVIOUS_TERMS)).toEqual([
      { term: "値引き", detail: "20% 引き（1 回 50 ドルまで）" },
      { term: "値引きの対象", detail: "カテゴリ：食品" },
      { term: "有効期限（日本時間）", detail: "2030/10/01 10:00" },
    ]);
  });

  it.each([
    ["商品に名前があれば、名前", PRODUCT, [[`product:${PRODUCT_ID}`, "りんご"]], "商品：りんご"],
    ["商品の名前が無ければ、ID", PRODUCT, [], `商品：名前は分かりません（ID: ${PRODUCT_ID}）`],
    [
      "カテゴリの名前が無ければ、ID",
      PREVIOUS_TERMS.content,
      [],
      `カテゴリ：名前は分かりません（ID: ${PREVIOUS_CATEGORY_ID}）`,
    ],
    [
      "同じ ID のカテゴリの名前しか無ければ、ID",
      PRODUCT,
      [[`category:${PRODUCT_ID}`, "食品"]],
      `商品：名前は分かりません（ID: ${PRODUCT_ID}）`,
    ],
    ["全商品なら、全商品", [...withoutScope, ["scopeKind", "all"]], [], "全商品"],
  ] as const)("対象が%sを示す", (_, content, labels, detail) => {
    expect(bulkIssueTermsOf({ content, labels })?.[1]).toEqual({ term: "値引きの対象", detail });
  });

  // ----- 異常系 -----
  it("発行条件として読めなければ null を返す", () => {
    expect(bulkIssueTermsOf({ content: withoutScope, labels: PREVIOUS_TERMS.labels })).toBeNull();
  });
});
