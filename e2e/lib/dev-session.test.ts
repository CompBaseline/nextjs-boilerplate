import { describe, expect, it } from "vitest";

import { testSessionRequest } from "./dev-session";

describe("testSessionRequest", () => {
  // ----- 正常系 -----
  it("役割を渡すと、その役割だけを求める", () => {
    expect(testSessionRequest("admin")).toEqual({ role: "admin" });
  });

  it("何も渡さなければ、発行の口の既定に任せる", () => {
    expect(testSessionRequest()).toEqual({});
  });

  // sample:begin
  it("未登録は、役割を求めず、登録できる状態を専用の主体で求める", () => {
    expect(testSessionRequest("unregistered")).toEqual({
      subject: "unregistered-viewer",
      registration: "eligible",
    });
  });
  // sample:end
});
