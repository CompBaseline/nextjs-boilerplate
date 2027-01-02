import { describe, expect, it } from "vitest";

import {
  type AccessPolicy,
  type AccessRequest,
  allowedOrigins,
  assertHostSpelling,
  assertSingleAddress,
  isAllowedCall,
  isAllowedHost,
  isLoopback,
  originOf,
  readOnlyReasonFor,
} from "./access";

const policy: AccessPolicy = { origins: ["http://127.0.0.1:6206"], token: "合言葉" };

const call: AccessRequest = {
  method: "POST",
  host: "127.0.0.1:6206",
  origin: "http://127.0.0.1:6206",
  token: "合言葉",
};

describe("assertHostSpelling", () => {
  it.each(["127.0.0.1", "localhost", "my-mac.local", "::1", "a"])("%s を受け入れる", (host) => {
    expect(assertHostSpelling(host)).toBeUndefined();
  });

  it.each(["", "-a", "a-", "http://127.0.0.1", "127.0.0.1:80", "a b", "a/b", "[::1]"])(
    "%j を断る",
    (host) => {
      expect(() => assertHostSpelling(host)).toThrow(`待ち受ける宛先を読めません: ${host}`);
    },
  );
});

describe("assertSingleAddress", () => {
  it.each(["127.0.0.1", "192.0.2.1", "::1"])("%s を受け入れる", (address) => {
    expect(assertSingleAddress(address)).toBeUndefined();
  });

  it.each(["0.0.0.0", "::", "0:0:0:0:0:0:0:0"])(
    "すべての口で待ち受ける %s を、直し方を添えて断る",
    (address) => {
      expect(() => assertSingleAddress(address)).toThrow(
        `${address} はすべての口で待ち受けます。使う口の IP アドレスかホスト名を VRT_COMPARE_HOST で渡してください。`,
      );
    },
  );
});

describe("isLoopback", () => {
  it.each(["127.0.0.1", "127.0.0.2", "::1"])("%s は、この機械の中だけに届く", (address) => {
    expect(isLoopback(address)).toBe(true);
  });

  it.each(["192.0.2.1", "128.0.0.1", "2001:db8::1"])("%s は、外からも届く", (address) => {
    expect(isLoopback(address)).toBe(false);
  });
});

describe("allowedOrigins", () => {
  it("この機械の中だけなら、localhost でも開ける", () => {
    expect(allowedOrigins("127.0.0.1", "127.0.0.1", 6206)).toEqual([
      "http://127.0.0.1:6206",
      "http://localhost:6206",
    ]);
  });

  it("外から届く宛先なら、渡した名前とその宛先だけで開ける", () => {
    expect(allowedOrigins("my-mac.local", "192.0.2.1", 6206)).toEqual([
      "http://my-mac.local:6206",
      "http://192.0.2.1:6206",
    ]);
  });
});

describe("originOf", () => {
  it("IPv6 の宛先を角括弧で囲む", () => {
    expect(new URL(originOf("::1", 6206))).toMatchObject({ hostname: "[::1]", port: "6206" });
  });

  it("ブラウザーが送る形に揃える", () => {
    expect(originOf("My-Mac.local", 80)).toBe("http://my-mac.local");
  });
});

describe("isAllowedHost", () => {
  it("大文字と小文字の違いは問わない", () => {
    const named = { ...policy, origins: ["http://my-mac.local:6206"] };

    expect(isAllowedHost("My-Mac.local:6206", named)).toBe(true);
  });

  it.each([undefined, "", "127.0.0.1", "127.0.0.1:6207", "rebind.example.test:6206"])(
    "待ち受けた宛先と違う %s を断る",
    (host) => {
      expect(isAllowedHost(host, policy)).toBe(false);
    },
  );
});

describe("isAllowedCall", () => {
  it("宛先、合言葉、送り元がそろった、比較を開く POST を通す", () => {
    expect(isAllowedCall(call, policy)).toBe(true);
  });

  it("画像を読む GET は、送り元が無くても通す", () => {
    expect(isAllowedCall({ ...call, method: "GET", origin: undefined }, policy)).toBe(true);
  });

  it.each([
    { name: "宛先が違う", change: { host: "rebind.example.test:6206" } },
    { name: "合言葉が無い", change: { token: undefined } },
    { name: "合言葉が短い", change: { token: "合" } },
    { name: "合言葉の長さだけが同じ", change: { token: "合言枼" } },
  ])("$name なら、比較を開く POST も画像を読む GET も断る", ({ change }) => {
    expect(isAllowedCall({ ...call, ...change }, policy)).toBe(false);
    expect(isAllowedCall({ ...call, ...change, method: "GET" }, policy)).toBe(false);
  });

  it.each([undefined, "null", "https://other.example.test"])(
    "送り元が %s の、比較を開く POST を断る",
    (origin) => {
      expect(isAllowedCall({ ...call, origin }, policy)).toBe(false);
    },
  );
});

describe("readOnlyReasonFor", () => {
  it.each([
    { address: "127.0.0.1", write: false },
    { address: "127.0.0.1", write: true },
    { address: "127.0.0.2", write: true },
    { address: "::1", write: true },
    { address: "192.0.2.1", write: true },
  ])("$address で write=$write なら、端末から起動していれば投稿できる", ({ address, write }) => {
    expect(readOnlyReasonFor(address, write, true)).toBeNull();
    expect(readOnlyReasonFor(address, write, false)).toContain("端末から起動していない");
  });

  it.each(["127.0.0.2", "::1", "192.0.2.1"])(
    "127.0.0.1 以外の %s では、指定しなければ投稿させない",
    (address) => {
      expect(readOnlyReasonFor(address, false, true)).toContain("VRT_COMPARE_WRITE=1");
    },
  );
});
