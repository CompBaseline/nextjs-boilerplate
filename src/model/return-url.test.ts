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

  it.each([
    "/.//example.com/steal",
    "/reports/..//example.com/steal",
    "/%2e//example.com/steal",
    "//internal.invalid//example.com/steal",
    "//internal.invalid//internal.invalid//example.com/steal",
  ])("解決した後の形が条件を満たさない復帰先はルートへ倒す", (candidate) => {
    expect(toSafeReturnUrl(candidate)).toBe("/");
  });

  it.each([
    "/reports/../account?sort=new#list",
    "/.//example.com/steal",
    "//internal.invalid//internal.invalid//example.com/steal",
    "//internal.invalid//internal.invalid//internal.invalid//example.com/steal",
  ])("検証を重ねても結果が変わらない", (candidate) => {
    const once = toSafeReturnUrl(candidate);

    expect(toSafeReturnUrl(once)).toBe(once);
    expect(toSafeReturnUrl(toSignInReturnUrl(once))).toBe(once);
  });
});

describe("toSignInReturnUrl", () => {
  it.each([
    ["/onboarding?returnUrl=%2Faccount%2Fsettings", "/account/settings"],
    ["/onboarding", "/mypage"],
    ["/onboarding?returnUrl=%2Fonboarding", "/"],
    ["/api/auth/login", "/"],
    ["/login?returnUrl=%2Fmypage", "/"],
    ["/mypage/edit?section=profile", "/mypage/edit?section=profile"],
  ])("復帰先 %s を %s に確定する", (candidate, expected) => {
    expect(toSignInReturnUrl(candidate)).toBe(expected);
  });
});
