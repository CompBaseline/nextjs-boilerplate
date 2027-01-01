import { describe, expect, it } from "vitest";

import { PRIMITIVE_TOKEN, SEMANTIC_TOKEN } from "@/model/generated/design-token";

import { cn } from "./cn";

describe("cn", () => {
  // ----- 正常系 -----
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

  it.each(["font-sans font-emphasis", "font-emphasis font-mono"])(
    "書体と太さは、並べる順に関わらず両方残す: %s",
    (classNames) => {
      expect(cn(classNames)).toBe(classNames);
    },
  );

  it("太さは最後の指定だけを残す", () => {
    expect(cn("font-emphasis", "font-normal")).toBe("font-normal");
    expect(cn("font-normal", "font-emphasis")).toBe("font-emphasis");
  });

  it.each([
    ["shadow-panel", "shadow-none"],
    ["shadow-sm", "shadow-glow-primary"],
    ["text-shadow-glow", "text-shadow-none"],
    ["blur-panel", "blur-none"],
    ["backdrop-blur-panel", "backdrop-blur-none"],
  ])("影とぼかしは、token の名前でも最後の指定だけを残す: %s, %s", (former, latter) => {
    expect(cn(former, latter)).toBe(latter);
  });

  it.each(["shadow-glow-primary shadow-primary", "text-shadow-glow text-shadow-primary"])(
    "影と影の色は、両方残す: %s",
    (classNames) => {
      expect(cn(classNames)).toBe(classNames);
    },
  );

  it.each([
    ...[...PRIMITIVE_TOKEN["font-weight"], ...SEMANTIC_TOKEN["font-weight"]].map((name) => [
      `font-${name}`,
      "font-normal",
    ]),
    ...SEMANTIC_TOKEN.shadow.map((name) => [`shadow-${name}`, "shadow-none"]),
    ...SEMANTIC_TOKEN["text-shadow"].map((name) => [`text-shadow-${name}`, "text-shadow-none"]),
    ...PRIMITIVE_TOKEN.blur.map((name) => [`backdrop-blur-${name}`, "backdrop-blur-none"]),
  ])("生成された token の名前を、その種類の指定として置き換える: %s, %s", (token, reset) => {
    expect(cn(token, reset)).toBe(reset);
  });
});
