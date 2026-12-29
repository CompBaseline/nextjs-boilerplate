import { describe, expect, it } from "vitest";

import { heldOperationRule } from "./operations";

describe("heldOperationRule", () => {
  // sample:begin
  // ----- 正常系 -----
  it.each([
    ["register", { sender: "registrant", hasTarget: false }],
    ["inquiry-message", { sender: "member", hasTarget: false }],
    ["inquiry-reply", { sender: "admin", hasTarget: true }],
    ["campaign-define", { sender: "admin", hasTarget: false }],
    ["product-discontinue", { sender: "admin", hasTarget: true }],
  ])("%s を送れる人と、対象の有無を返す", (operation, rule) => {
    expect(heldOperationRule(operation)).toEqual(rule);
  });
  // sample:end

  // ----- 異常系 -----
  it.each(["unknown", "", "toString"])("宣言していない操作 %j には null を返す", (operation) => {
    expect(heldOperationRule(operation)).toBeNull();
  });
});
