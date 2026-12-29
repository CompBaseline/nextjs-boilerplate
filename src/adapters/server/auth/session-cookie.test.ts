import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertCookieFits,
  baseCookieOptions,
  CookieTooLargeError,
  SESSION_COOKIE_NAME,
  TRANSACTION_COOKIE_NAME,
  turnCookieOptions,
} from "./session-cookie";

const redirectUri = vi.hoisted(() => ({ value: "http://localhost:3000/api/auth/callback" }));

vi.mock("@/config/auth/auth.server", () => ({
  getAuthConfig: () => ({ redirectUri: redirectUri.value }),
}));

beforeEach(() => {
  redirectUri.value = "http://localhost:3000/api/auth/callback";
});

describe("baseCookieOptions", () => {
  // ----- 正常系 -----
  it("client の JS から読めないようにする", () => {
    expect(baseCookieOptions().httpOnly).toBe(true);
  });

  it("SameSite に lax を指定する", () => {
    expect(baseCookieOptions().sameSite).toBe("lax");
  });

  it("コールバック URL が HTTPS なら Secure を付ける", () => {
    redirectUri.value = "https://app.example.test/api/auth/callback";

    expect(baseCookieOptions().secure).toBe(true);
  });

  it("コールバック URL が HTTP なら Secure を付けない", () => {
    expect(baseCookieOptions().secure).toBe(false);
  });
});

describe("turnCookieOptions", () => {
  // ----- 正常系 -----
  it.each(["http://localhost:3000", "https://app.example.test"])(
    "%s では、ブラウザから読める点だけを共通の属性から変える",
    (origin) => {
      redirectUri.value = `${origin}/api/auth/callback`;

      expect(turnCookieOptions()).toEqual({ ...baseCookieOptions(), httpOnly: false });
    },
  );
});

describe("SESSION_COOKIE_NAME", () => {
  // ----- 正常系 -----
  it("用途を接頭辞に含める", () => {
    expect(SESSION_COOKIE_NAME).toBe("auth_session");
  });
});

describe("TRANSACTION_COOKIE_NAME", () => {
  // ----- 正常系 -----
  it("session の cookie と別の名前にする", () => {
    expect(TRANSACTION_COOKIE_NAME).not.toBe(SESSION_COOKIE_NAME);
  });
});

describe("assertCookieFits", () => {
  // ----- 正常系 -----
  it.each([
    { name: SESSION_COOKIE_NAME, value: "a".repeat(4084) },
    { name: TRANSACTION_COOKIE_NAME, value: "a".repeat(4089) },
    { name: SESSION_COOKIE_NAME, value: `${"a".repeat(4081)}+` },
  ])("$name と値の合計が 4096 バイトなら通す", ({ name, value }) => {
    expect(() => assertCookieFits(name, value)).not.toThrow();
  });

  // ----- 異常系 -----
  it.each([
    { name: SESSION_COOKIE_NAME, value: "a".repeat(4085), kind: "ASCII だけ" },
    { name: TRANSACTION_COOKIE_NAME, value: "a".repeat(4090), kind: "ASCII だけ" },
    { name: SESSION_COOKIE_NAME, value: `${"a".repeat(4082)}+`, kind: "符号化で 3 文字になる記号" },
    {
      name: SESSION_COOKIE_NAME,
      value: `${"a".repeat(4076)}あ`,
      kind: "符号化で 9 文字になる文字",
    },
  ])("$name と符号化した値の合計が 4097 バイトなら断る（$kind）", ({ name, value }) => {
    expect(() => assertCookieFits(name, value)).toThrow(CookieTooLargeError);
  });
});

describe("CookieTooLargeError", () => {
  // ----- 正常系 -----
  it("cookie の名前と大きさだけを伝え、値を含めない", () => {
    let thrown: unknown;
    try {
      assertCookieFits(SESSION_COOKIE_NAME, "secret".repeat(1000));
    } catch (error) {
      thrown = error;
    }

    expect(String(thrown)).toBe(
      "CookieTooLargeError: auth_session は 6012 バイトで、上限の 4096 バイトを超えています",
    );
  });
});
