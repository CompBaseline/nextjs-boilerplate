import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("cn", () => {
  it("条件付きの class 名を連結する", () => {
    expect(cn("flex", false, undefined, "items-center")).toBe("flex items-center");
  });

  it("競合する Tailwind utility は最後の指定を残す", () => {
    expect(cn("px-2", "px-4", "text-sm", "text-base")).toBe("px-4 text-base");
  });

  it("文字の大きさを後から変えても、先に指定した行の高さを残す", () => {
    expect(cn("leading-none", "text-base")).toBe("leading-none text-base");
  });

  it("行の高さを含む文字の大きさは、先に指定した行の高さを置き換える", () => {
    expect(cn("leading-none", "text-base/6")).toBe("text-base/6");
  });
});
