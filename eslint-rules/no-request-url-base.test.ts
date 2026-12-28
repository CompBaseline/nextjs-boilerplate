import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import noRequestUrlBase from "./no-request-url-base";

const ruleTester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const errors = [{ messageId: "requestUrlBase" }];

describe("noRequestUrlBase", () => {
  // ----- 正常系 -----
  it("要求の URL を基準にしない組み方を通す", () => {
    ruleTester.run("no-request-url-base", noRequestUrlBase, {
      valid: [
        // 要求の URL を読むだけの形。
        "const params = new URL(request.url).searchParams;",
        'const id = new URL(request.url).searchParams.get("id"); new URL("/login", id);',
        // 要求の URL が、基準ではなく行き先の側にある形。
        "new URL(request.url, origin);",
        // 設定した URL を基準にする形。
        'new URL("/login", config.redirectUri);',
        'const url = new URL(config.redirectUri); new URL("/login", url);',
        'new URL("/login", "https://shop.example.test");',
        // 要求のほかの値と、要求でないものの `url`。
        'new URL("/login", request.referrer);',
        'new URL("/login", response.url);',
        'new URL("/login", request.url.pathname);',
        // 名前だけが同じ別のもの。
        'new URLPattern("/login", request.url);',
        'new api.URL("/login", request.url);',
        'URL("/login", request.url);',
      ],
      invalid: [],
    });
  });

  it("基準の綴りがその場で決まらない形は見ない", () => {
    ruleTester.run("no-request-url-base", noRequestUrlBase, {
      valid: [
        'function login(url) { return new URL("/login", url); }',
        'const { url } = request; new URL("/login", url);',
        'const { origin } = new URL(request.url); new URL("/login", origin);',
        'let url = request.url; new URL("/login", url);',
        'new URL("/login", request[key]);',
        'new URL("/login", unknown);',
        'const url = make(request.url); new URL("/login", url);',
        'for (const base of bases) { new URL("/login", base); }',
        "new URL(...parts);",
        // 自分自身を指す `const` でも止まる。
        'const url = new URL(url.href); new URL("/login", url);',
      ],
      invalid: [],
    });
  });

  // ----- 異常系 -----
  it("要求の URL を基準に組む形を挙げる", () => {
    ruleTester.run("no-request-url-base", noRequestUrlBase, {
      valid: [],
      invalid: [
        { code: 'Response.redirect(new URL("/login", request.url), 302);', errors },
        { code: 'new URL("/login", request["url"]);', errors },
        { code: 'new URL("/login", request.nextUrl);', errors },
        { code: 'new URL("/login", new URL(request.url));', errors },
        { code: 'new URL("/login", new URL(request.url).origin);', errors },
        { code: 'new URL("/login", request.nextUrl.href);', errors },
      ],
    });
  });

  it("要求の URL を入れた const を基準にする形も挙げる", () => {
    ruleTester.run("no-request-url-base", noRequestUrlBase, {
      valid: [],
      invalid: [
        { code: 'const base = request.url; new URL("/login", base);', errors },
        {
          code: 'const url = new URL(request.url); function f() { return new URL("/login", url); }',
          errors,
        },
        {
          code: 'const url = new URL(request.url); const { origin } = url; const base = url.origin; new URL("/login", base);',
          errors,
        },
      ],
    });
  });
});
