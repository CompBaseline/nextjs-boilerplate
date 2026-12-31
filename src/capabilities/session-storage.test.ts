// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  listSessionKeys,
  readSessionItem,
  removeSessionItem,
  writeSessionItem,
} from "./session-storage";

const withoutStorage = () => {
  vi.stubGlobal("sessionStorage", undefined);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get: () => {
      throw new DOMException("使えません", "SecurityError");
    },
  });
};

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("listSessionKeys", () => {
  // ----- 正常系 -----
  it("いまある保存キーを全部並べる", () => {
    sessionStorage.setItem("a", "1");
    sessionStorage.setItem("b", "2");

    expect(listSessionKeys()?.toSorted()).toEqual(["a", "b"]);
  });

  // ----- 異常系 -----
  it("仕組みを使えなければ、空の並びと分けて null を返す", () => {
    expect(listSessionKeys()).toEqual([]);
    withoutStorage();

    expect(listSessionKeys()).toBeNull();
  });
});

describe("readSessionItem", () => {
  // ----- 正常系 -----
  it("預けた値を読み、無ければ null を読む", () => {
    sessionStorage.setItem("a", "1");

    expect(readSessionItem("a")).toEqual({ kind: "read", value: "1" });
    expect(readSessionItem("b")).toEqual({ kind: "read", value: null });
  });

  // ----- 異常系 -----
  it("仕組みを使えなければ、値が無いことと分けて答える", () => {
    withoutStorage();

    expect(readSessionItem("a")).toEqual({ kind: "failed" });
  });
});

describe("writeSessionItem", () => {
  // ----- 正常系 -----
  it("値を預け、前の値を置き換える", () => {
    expect(writeSessionItem("a", "1")).toBe(true);
    expect(writeSessionItem("a", "2")).toBe(true);

    expect(sessionStorage.getItem("a")).toBe("2");
  });

  // ----- 異常系 -----
  it("入り切らなければ false を返し、前の値を残す", () => {
    sessionStorage.setItem("a", "1");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("入り切りません", "QuotaExceededError");
    });

    expect(writeSessionItem("a", "2")).toBe(false);
    expect(sessionStorage.getItem("a")).toBe("1");
  });
});

describe("removeSessionItem", () => {
  // ----- 正常系 -----
  it("思っている値のままなら、その保存キーだけを消す", () => {
    sessionStorage.setItem("a", "1");
    sessionStorage.setItem("b", "1");

    expect(removeSessionItem("a", "1")).toBe(true);
    expect(sessionStorage.getItem("a")).toBeNull();
    expect(sessionStorage.getItem("b")).toBe("1");
  });

  it("後から置かれた別の値は消さない", () => {
    sessionStorage.setItem("a", "newer");

    expect(removeSessionItem("a", "1")).toBe(true);
    expect(sessionStorage.getItem("a")).toBe("newer");
  });

  // ----- 異常系 -----
  it("消せなければ false を返す", () => {
    sessionStorage.setItem("a", "1");
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("使えません", "SecurityError");
    });

    expect(removeSessionItem("a", "1")).toBe(false);
  });
});
