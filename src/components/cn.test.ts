import { describe, expect, it } from "vitest";

import { PRIMITIVE_TOKEN, SEMANTIC_TOKEN } from "@/model/generated/design-token";

import { cn } from "./cn";

const GENERATED_TOKENS: readonly Readonly<Record<string, readonly string[]>>[] = [
  PRIMITIVE_TOKEN,
  SEMANTIC_TOKEN,
];

/** token の種類ごとの、utility の頭と、置き換わる相手と、並べて残る相手。 */
const TOKEN_UTILITIES = [
  { kind: "font-weight", utility: "font", reset: "font-thin", beside: "font-sans" },
  { kind: "shadow", utility: "shadow", reset: "shadow-none", beside: "shadow-black" },
  {
    kind: "text-shadow",
    utility: "text-shadow",
    reset: "text-shadow-none",
    beside: "text-shadow-black",
  },
  { kind: "blur", utility: "blur", reset: "blur-none", beside: "backdrop-blur-none" },
  {
    kind: "blur",
    utility: "backdrop-blur",
    reset: "backdrop-blur-none",
    beside: "blur-none",
  },
];

/** 生成された一覧にある、`kind` の token の名前。 */
function tokenNames(kind: string): string[] {
  return GENERATED_TOKENS.flatMap((tokens) => tokens[kind] ?? []);
}

const TOKEN_CASES = TOKEN_UTILITIES.flatMap(({ kind, utility, reset, beside }) =>
  tokenNames(kind).map((name) => ({ token: `${utility}-${name}`, reset, beside })),
);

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

  it.each(TOKEN_UTILITIES)(
    "$utility-* に当たる token の名前が、生成された一覧にある",
    ({ kind }) => {
      expect(tokenNames(kind)).not.toHaveLength(0);
    },
  );

  it.each(TOKEN_CASES)("$token と $reset は、後の指定だけを残す", ({ token, reset }) => {
    expect(cn(token, reset)).toBe(reset);
    expect(cn(reset, token)).toBe(token);
  });

  it.each(TOKEN_CASES)("$token と $beside は、並べる順に関わらず両方残す", ({ token, beside }) => {
    expect(cn(token, beside)).toBe(`${token} ${beside}`);
    expect(cn(beside, token)).toBe(`${beside} ${token}`);
  });
});
