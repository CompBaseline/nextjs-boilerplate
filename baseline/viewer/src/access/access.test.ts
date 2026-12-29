// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  forgetPullRequest,
  isNewLaunch,
  parsePullRequest,
  rememberPullRequest,
  takeAccess,
} from "./access";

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
    expect(window.history).toHaveLength(entries);
  });

  it("履歴の 1 件に付いている state は残す", () => {
    window.history.replaceState({ mark: 1 }, "", "#pr=7");

    rememberPullRequest(window, 8);

    expect(window.history.state).toEqual({ mark: 1 });
    expect(window.location.hash).toBe("#pr=8");
  });
});

describe("forgetPullRequest", () => {
  it("URL から番号を外し、戻る操作の履歴は増やさない", () => {
    rememberPullRequest(window, 7);
    const entries = window.history.length;

    forgetPullRequest(window);

    expect(window.location.hash).toBe("");
    expect(window.history).toHaveLength(entries);
  });
});

describe("isNewLaunch", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/#pr=7");
    takeAccess(window);
  });

  it.each([
    { name: "見せている PR の番号のまま", hash: "#pr=7", expected: false },
    { name: "番号が無い", hash: "#", expected: false },
    { name: "別の PR の番号", hash: "#pr=8", expected: true },
    { name: "合言葉があり、番号は同じ", hash: "#token=abc&pr=7", expected: true },
    { name: "合言葉だけ", hash: "#token=abc", expected: true },
  ])("$name なら $expected", ({ hash, expected }) => {
    window.history.replaceState(null, "", hash);

    expect(isNewLaunch(window)).toBe(expected);
  });

  it("別の PR を開いた後は、その番号を新しい起動とみなさない", () => {
    rememberPullRequest(window, 8);

    expect(isNewLaunch(window)).toBe(false);
  });

  it("番号を外した後に、外した番号の URL が入れば、新しい起動とみなす", () => {
    forgetPullRequest(window);
    window.history.replaceState(null, "", "#pr=7");

    expect(isNewLaunch(window)).toBe(true);
  });
});
