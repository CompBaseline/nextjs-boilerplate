import { describe, expect, it } from "vitest";

import {
  authClientIdValidator,
  authIdpOriginsValidator,
  authIssuerValidator,
  authModeValidator,
  authRedirectUriValidator,
  authScopesValidator,
  authSessionSecretValidator,
  isServedOverTls,
  toIdpOrigins,
} from "./auth.schema";

describe("authIssuerValidator", () => {
  // ----- 正常系 -----
  it("https の issuer を受け入れる", () => {
    expect(authIssuerValidator().safeParse("https://id.example.test").success).toBe(true);
  });

  it.each([
    "https://id.example.test/realms/shop",
    "http://localhost:2010/default",
    "http://mock_idp:8080/default",
    "http://[::1]:2010/default",
  ])("パスやポートの付いた issuer を受け入れる (%s)", (issuer) => {
    expect(authIssuerValidator().safeParse(issuer).data).toBe(issuer);
  });

  // ----- 異常系 -----
  it("http(s) 以外の issuer を拒否する", () => {
    expect(authIssuerValidator().safeParse("ftp://id.example.test").success).toBe(false);
  });

  it.each(["https://*.example.test/realms/shop", "https://id.example.test;script-src/realms/shop"])(
    "CSP の source に書けないホスト名を拒否する (%s)",
    (issuer) => {
      expect(authIssuerValidator().safeParse(issuer).success).toBe(false);
    },
  );
});

describe("authIdpOriginsValidator", () => {
  // ----- 正常系 -----
  it.each([undefined, "", " , "])("指定が無ければ空の一覧にする (%j)", (value) => {
    expect(authIdpOriginsValidator(false).safeParse(value).data).toEqual([]);
  });

  it("カンマ区切りの https の origin を、前後の空白を除いて並べる", () => {
    expect(
      authIdpOriginsValidator(false).safeParse(
        "https://login.example.test, https://logout.example.test:8443",
      ).data,
    ).toEqual(["https://login.example.test", "https://logout.example.test:8443"]);
  });

  it.each(["http://localhost:2010", "http://127.0.0.1:2010"])(
    "開発と CI ではループバックの http を受け入れる (%s)",
    (origin) => {
      expect(authIdpOriginsValidator(true).safeParse(origin).data).toEqual([origin]);
    },
  );

  // ----- 異常系 -----
  it.each([
    ["パス", "https://login.example.test/authorize"],
    ["末尾のスラッシュ", "https://login.example.test/"],
    ["大文字", "https://LOGIN.example.test"],
    ["利用者名", "https://user@login.example.test"],
    ["既定のポート", "https://login.example.test:443"],
    ["ワイルドカード", "https://*.example.test"],
    ["ディレクティブの区切り", "https://login.example.test;script-src"],
    ["引用符", "https://login'.example.test"],
    ["空白", "https://login.example.test https://other.example.test"],
    ["IPv6 アドレス", "https://[::1]"],
    ["URL でない値", "login.example.test"],
    ["http(s) 以外", "ftp://login.example.test"],
  ])("%s を含む値を、開発と CI でも拒否する", (_label, value) => {
    expect(authIdpOriginsValidator(true).safeParse(value).success).toBe(false);
  });

  it("1 つでも不正なら全体を拒否する", () => {
    expect(
      authIdpOriginsValidator(false).safeParse("https://login.example.test,https://*.example.test")
        .success,
    ).toBe(false);
  });

  it("開発と CI でも、ループバックでない http を拒否する", () => {
    expect(authIdpOriginsValidator(true).safeParse("http://login.example.test").success).toBe(
      false,
    );
  });

  it("開発と CI でなければ、ループバックの http も拒否する", () => {
    expect(authIdpOriginsValidator(false).safeParse("http://localhost:2010").success).toBe(false);
  });
});

describe("toIdpOrigins", () => {
  // ----- 正常系 -----
  it("宣言が無ければ、issuer の origin だけを返す", () => {
    expect(toIdpOrigins("https://id.example.test/realms/shop", [])).toEqual([
      "https://id.example.test",
    ]);
  });

  it("issuer の origin に続けて、宣言した origin を並べる", () => {
    expect(
      toIdpOrigins("https://id.example.test/realms/shop", [
        "https://login.example.test",
        "https://logout.example.test",
      ]),
    ).toEqual([
      "https://id.example.test",
      "https://login.example.test",
      "https://logout.example.test",
    ]);
  });

  it("重なった origin は 1 つにする", () => {
    expect(
      toIdpOrigins("https://id.example.test/realms/shop", [
        "https://id.example.test",
        "https://login.example.test",
        "https://login.example.test",
      ]),
    ).toEqual(["https://id.example.test", "https://login.example.test"]);
  });
});

describe("authModeValidator", () => {
  // ----- 正常系 -----
  it("開発用の開始先を受け入れる", () => {
    expect(authModeValidator().safeParse("dev").data).toBe("dev");
  });

  it("省略を IdP へ倒す", () => {
    expect(authModeValidator().safeParse(undefined).data).toBe("idp");
  });

  // ----- 異常系 -----
  it("宣言に無い開始先を拒否する", () => {
    expect(authModeValidator().safeParse("unsupported").success).toBe(false);
  });
});

describe("authRedirectUriValidator", () => {
  // ----- 正常系 -----
  it("http の redirect URI を受け入れる", () => {
    expect(authRedirectUriValidator().safeParse("http://app.example.test/callback").success).toBe(
      true,
    );
  });

  // ----- 異常系 -----
  it("http(s) 以外の redirect URI を拒否する", () => {
    expect(authRedirectUriValidator().safeParse("ftp://app.example.test/callback").success).toBe(
      false,
    );
  });
});

describe("authClientIdValidator", () => {
  // ----- 正常系 -----
  it("空でない client ID を受け入れる", () => {
    expect(authClientIdValidator().safeParse("web-app").success).toBe(true);
  });

  // ----- 異常系 -----
  it("空の client ID を拒否する", () => {
    expect(authClientIdValidator().safeParse("").success).toBe(false);
  });
});

describe("authScopesValidator", () => {
  // ----- 正常系 -----
  it("空白区切りの scope 列を受け入れる", () => {
    expect(authScopesValidator().safeParse("openid profile").success).toBe(true);
  });

  // ----- 異常系 -----
  it("空白だけの scope を拒否する", () => {
    expect(authScopesValidator().safeParse("   ").success).toBe(false);
  });
});

describe("authSessionSecretValidator", () => {
  // ----- 正常系 -----
  it("32 文字の session secret を受け入れる", () => {
    expect(
      authSessionSecretValidator(false).safeParse("01234567890123456789012345678901").success,
    ).toBe(true);
  });

  it("開発と CI では同梱の値を受け入れる", () => {
    expect(
      authSessionSecretValidator(true).safeParse(
        "local-development-session-secret-change-before-production",
      ).success,
    ).toBe(true);
  });

  // ----- 異常系 -----
  it("32 文字に満たない session secret を拒否する", () => {
    expect(
      authSessionSecretValidator(false).safeParse("0123456789012345678901234567890").success,
    ).toBe(false);
  });

  it("同梱の値のままなら拒否する", () => {
    expect(
      authSessionSecretValidator(false).safeParse(
        "local-development-session-secret-change-before-production",
      ).success,
    ).toBe(false);
  });

  it("CI 用の同梱値も本番では拒否する", () => {
    expect(
      authSessionSecretValidator(false).safeParse(
        "ci-session-secret-must-never-be-used-in-production",
      ).success,
    ).toBe(false);
  });
});

describe("isServedOverTls", () => {
  // ----- 正常系 -----
  it("callback URL が https なら https で配信されていると判定する", () => {
    expect(isServedOverTls("https://shop.example.com/api/auth/callback")).toBe(true);
  });

  // ----- 異常系 -----
  it("callback URL が http なら https で配信されていないと判定する", () => {
    expect(isServedOverTls("http://localhost:3000/api/auth/callback")).toBe(false);
  });
});
