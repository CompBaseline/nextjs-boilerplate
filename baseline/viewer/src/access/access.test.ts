// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import { parsePullRequest, rememberPullRequest, takeAccess } from "./access";

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("parsePullRequest", () => {
  it.each(["7", "#7", " 7 ", "７", "＃７"])("%j を 7 番と読む", (text) => {
    expect(parsePullRequest(text)).toBe(7);
  });

  it.each(["", "0", "-7", "7.5", "7a", "07", "9".repeat(20)])("%j は番号と読まない", (text) => {
    expect(parsePullRequest(text)).toBeNull();
  });
});

describe("takeAccess", () => {
  it("合言葉と PR の番号を受け取り、合言葉だけを URL から消す", () => {
    window.history.replaceState(null, "", "/#token=abc&pr=7");

    expect(takeAccess(window)).toEqual({ token: "abc", pullRequest: 7 });
    expect(window.location.hash).toBe("#pr=7");
  });

  it("読み込み直しても、同じタブなら合言葉を引き継ぐ", () => {
    window.history.replaceState(null, "", "/#token=abc&pr=7");
    takeAccess(window);

    expect(takeAccess(window)).toEqual({ token: "abc", pullRequest: 7 });
  });

  it("新しい合言葉で開き直したら、前の合言葉を使わない", () => {
    window.history.replaceState(null, "", "/#token=old");
    takeAccess(window);
    window.history.replaceState(null, "", "/#token=new");
    takeAccess(window);

    expect(takeAccess(window)).toEqual({ token: "new", pullRequest: null });
  });

  it("合言葉も番号も無ければ、空のまま返す", () => {
    expect(takeAccess(window)).toEqual({ token: "", pullRequest: null });
  });
});

describe("rememberPullRequest", () => {
  it("開いた PR の番号を URL に残し、戻る操作の履歴は増やさない", () => {
    const entries = window.history.length;

    rememberPullRequest(window, 7);

    expect(window.location.hash).toBe("#pr=7");
    expect(window.history.length).toBe(entries);
  });
});
