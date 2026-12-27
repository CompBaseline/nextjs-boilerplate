import { describe, expect, it } from "vitest";
import { toSafeReturnUrl, toSignInReturnUrl } from "./return-url";

describe("toSafeReturnUrl", () => {
  // ----- 正常系 -----
  it("同一 origin の相対パスをそのまま通す", () => {
    expect(toSafeReturnUrl("/reports/1")).toBe("/reports/1");
  });

  it("クエリとフラグメントを保つ", () => {
    expect(toSafeReturnUrl("/reports?sort=new#list")).toBe("/reports?sort=new#list");
  });

  it("解決した後の形で返す", () => {
    expect(toSafeReturnUrl("/reports/../account?sort=new#list")).toBe("/account?sort=new#list");
  });

  it("パスの途中に連続するスラッシュは保つ", () => {
    expect(toSafeReturnUrl("/reports//1")).toBe("/reports//1");
  });

  it("ルートのパスを通す", () => {
    expect(toSafeReturnUrl("/")).toBe("/");
  });

  it("復帰先が無ければルートへ倒す", () => {
    expect(toSafeReturnUrl(null)).toBe("/");
  });

  it("未指定ならルートへ倒す", () => {
    expect(toSafeReturnUrl(undefined)).toBe("/");
  });

  it("空文字列ならルートへ倒す", () => {
    expect(toSafeReturnUrl("")).toBe("/");
  });

  // ----- 異常系 -----
  it("scheme 付きの絶対 URL を落とす", () => {
    expect(toSafeReturnUrl("https://example.com/steal")).toBe("/");
  });

  it("protocol-relative URL を落とす", () => {
    expect(toSafeReturnUrl("//example.com/steal")).toBe("/");
  });

  it("バックスラッシュで始まる protocol-relative URL を落とす", () => {
    expect(toSafeReturnUrl("/\\example.com/steal")).toBe("/");
  });

  it("タブを挟んで protocol-relative に化ける形を落とす", () => {
    expect(toSafeReturnUrl("/\t/example.com/steal")).toBe("/");
  });

  it("改行を挟んで protocol-relative に化ける形を落とす", () => {
    expect(toSafeReturnUrl("/\n/example.com/steal")).toBe("/");
  });

  it("復帰改行を挟んで protocol-relative に化ける形を落とす", () => {
    expect(toSafeReturnUrl("/\r/example.com/steal")).toBe("/");
  });

  it("先頭が / でないパスを落とす", () => {
    expect(toSafeReturnUrl("reports/1")).toBe("/");
  });

  it("URL として読めない復帰先はルートへ倒す", () => {
    expect(toSafeReturnUrl("//")).toBe("/");
  });

  it.each([
    "/.//",
    "/.//example.com/steal",
    "/reports/..//example.com/steal",
    "/%2e//example.com/steal",
    "//internal.invalid//example.com/steal",
    "//internal.invalid//internal.invalid//example.com/steal",
  ])("解決した後の形が条件を満たさない復帰先はルートへ倒す", (candidate) => {
    expect(toSafeReturnUrl(candidate)).toBe("/");
  });

  it.each([
    "/.//example.com/steal",
    "//internal.invalid//internal.invalid//example.com/steal",
    "//internal.invalid//internal.invalid//internal.invalid//example.com/steal",
  ])("検証を重ねても結果が変わらない", (candidate) => {
    const once = toSafeReturnUrl(candidate);

    expect(toSafeReturnUrl(once)).toBe(once);
    expect(toSignInReturnUrl(once)).toBe(once);
  });
});

describe("toSignInReturnUrl", () => {
  // ----- 正常系 -----
  it.each([
    ["/onboarding?returnUrl=%2Faccount%2Fsettings", "/account/settings"],
    ["/onboarding", "/mypage"],
    ["/mypage/edit?section=profile", "/mypage/edit?section=profile"],
    ["/account?sort=new#list", "/account?sort=new#list"],
    ["/api/authors/1", "/api/authors/1"],
  ])("復帰先 %s を %s に確定する", (candidate, expected) => {
    expect(toSignInReturnUrl(candidate)).toBe(expected);
  });

  // ----- 異常系 -----
  it.each([
    ["/onboarding?returnUrl=%2Fonboarding", "/"],
    ["/api/auth/login", "/"],
    ["/api/auth/logout", "/"],
    ["/login?returnUrl=%2Fmypage", "/"],
  ])("復帰先 %s を %s に確定する", (candidate, expected) => {
    expect(toSignInReturnUrl(candidate)).toBe(expected);
  });

  it.each([
    "/.//example.com/steal",
    "//example.com/steal",
    "/onboarding?returnUrl=%2F%2F%5B",
    "/onboarding?returnUrl=%2F.%2F%2Fexample.com%2Fsteal",
    "/onboarding?returnUrl=%2F%2Fexample.com%2Fsteal",
  ])("条件を満たさない復帰先はルートへ倒す", (candidate) => {
    expect(toSignInReturnUrl(candidate)).toBe("/");
  });
});
