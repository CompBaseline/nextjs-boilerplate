import { describe, expect, it } from "vitest";

import {
  formatCspViolation,
  formatProblems,
  isCancelledNavigation,
  isReportableConsoleError,
  isServerError,
  isTransportFailure,
  isViewerCheckRefusedOnLeaving,
} from "./browser-errors";

const ORIGIN = "http://app.example:3000";

describe("isTransportFailure", () => {
  // ----- 正常系 -----
  it("接続そのものの失敗を異常として数える", () => {
    expect(isTransportFailure("net::ERR_CONNECTION_REFUSED")).toBe(true);
  });

  it.each(["NS_ERROR_NET_PARTIAL_TRANSFER", "NS_ERROR_NET_RESET", "NS_ERROR_NET_INTERRUPT"])(
    "Firefox で、サーバーの側が切った %s は数える",
    (errorText) => {
      expect(isTransportFailure(errorText)).toBe(true);
    },
  );

  // ----- 異常系 -----
  it("Chromium が報せる打ち切りを異常として数えない", () => {
    expect(isTransportFailure("net::ERR_ABORTED")).toBe(false);
  });

  it("Firefox が報せる打ち切りを異常として数えない", () => {
    expect(isTransportFailure("NS_BINDING_ABORTED")).toBe(false);
  });

  it("Firefox で、ページが応答の本文を捨てた場合は数えない", () => {
    expect(isTransportFailure("NS_BASE_STREAM_CLOSED")).toBe(false);
  });

  it("WebKit が報せる打ち切りを異常として数えない", () => {
    expect(isTransportFailure("Load request cancelled")).toBe(false);
  });

  it("理由が読めない失敗を異常として数えない", () => {
    expect(isTransportFailure(undefined)).toBe(false);
  });
});

describe("isCancelledNavigation", () => {
  /**
   * WebKit が例外にする文を作る。
   *
   * @param url - 読み込み先
   * @returns 例外の説明
   */
  const refused = (url: string) =>
    `Fetch API cannot load ${url} due to access control checks.\n    at A (${ORIGIN}/chunk.js:1:1)`;

  // ----- 正常系 -----
  it("画面を離れて打ち切られた、router の読み込みを打ち切りと見る", () => {
    expect(isCancelledNavigation(refused(`${ORIGIN}/items?_rsc=1a2b3`), ORIGIN)).toBe(true);
  });

  // ----- 異常系 -----
  it("別の origin に拒まれた読み込みは打ち切りと見ない", () => {
    expect(isCancelledNavigation(refused("http://other.example/items?_rsc=1a2b3"), ORIGIN)).toBe(
      false,
    );
  });

  it("画面が自分で始めた読み込みは打ち切りと見ない", () => {
    expect(isCancelledNavigation(refused(`${ORIGIN}/api/items`), ORIGIN)).toBe(false);
  });

  it("URL として読めない文は打ち切りと見ない", () => {
    expect(isCancelledNavigation(refused("items?_rsc=1a2b3"), ORIGIN)).toBe(false);
  });

  it("ほかの例外は打ち切りと見ない", () => {
    expect(isCancelledNavigation("TypeError: undefined is not a function", ORIGIN)).toBe(false);
  });
});

describe("isViewerCheckRefusedOnLeaving", () => {
  const CHECK = `${ORIGIN}/api/submissions/who`;
  const CALLED_AT = `\n    at A (${ORIGIN}/chunk.js:1:1)`;
  const refused = (url: string) => `Fetch API cannot load ${url} due to access control checks.`;

  // ----- 正常系 -----
  it("移り始めた後に拒まれた、見ている人を確かめる照会と見る", () => {
    expect(isViewerCheckRefusedOnLeaving(`${refused(CHECK)}${CALLED_AT}`, ORIGIN)).toBe(true);
  });

  // ----- 異常系 -----
  it.each([
    { title: "ほかのパス", detail: `${refused(`${ORIGIN}/api/items`)}${CALLED_AT}` },
    { title: "同じパスで始まる、ほかのパス", detail: `${refused(`${CHECK}/other`)}${CALLED_AT}` },
    { title: "問い合わせ文字列の付いた送り先", detail: `${refused(`${CHECK}?a=1`)}${CALLED_AT}` },
    {
      title: "別の origin",
      detail: `${refused("http://other.example/api/submissions/who")}${CALLED_AT}`,
    },
    { title: "呼び出し位置の無い物", detail: refused(CHECK) },
    { title: "別の文", detail: `TypeError: Load failed ${CHECK}${CALLED_AT}` },
  ])("$title は、今までどおり異常と見る", ({ detail }) => {
    expect(isViewerCheckRefusedOnLeaving(detail, ORIGIN)).toBe(false);
  });
});

describe("isReportableConsoleError", () => {
  // ----- 正常系 -----
  it("JavaScript が書いた error を異常として数える", () => {
    expect(isReportableConsoleError("error", 1)).toBe(true);
  });

  // ----- 異常系 -----
  it("ブラウザ自身が書いた error を異常として数えない", () => {
    expect(isReportableConsoleError("error", 0)).toBe(false);
  });

  it("警告を異常として数えない", () => {
    expect(isReportableConsoleError("warning", 1)).toBe(false);
  });

  it("開発中の出力を異常として数えない", () => {
    expect(isReportableConsoleError("log", 1)).toBe(false);
  });
});

describe("isServerError", () => {
  // ----- 正常系 -----
  it("5xx を異常として数える", () => {
    expect(isServerError(500)).toBe(true);
  });

  // ----- 異常系 -----
  it("5xx の 1 つ手前を異常として数えない", () => {
    expect(isServerError(499)).toBe(false);
  });

  it("設計された 4xx を異常として数えない", () => {
    expect(isServerError(404)).toBe(false);
  });

  it("成功を異常として数えない", () => {
    expect(isServerError(200)).toBe(false);
  });
});

describe("formatCspViolation", () => {
  // ----- 正常系 -----
  it("拒んだディレクティブと読み込み先に、出所を添える", () => {
    expect(
      formatCspViolation({
        violatedDirective: "script-src-elem",
        blockedURI: "https://probe.invalid/script.js",
        sourceFile: "http://127.0.0.1:3000/about",
        lineNumber: 12,
      }),
    ).toBe(
      "script-src-elem が https://probe.invalid/script.js を拒否 (http://127.0.0.1:3000/about:12)",
    );
  });

  // ----- 異常系 -----
  it("出所が採れなければ場所を省く", () => {
    expect(
      formatCspViolation({
        violatedDirective: "img-src",
        blockedURI: "data",
        sourceFile: "",
        lineNumber: 0,
      }),
    ).toBe("img-src が data を拒否");
  });
});

describe("formatProblems", () => {
  // ----- 正常系 -----
  it("経路を頭に出して 1 行ずつ並べる", () => {
    expect(
      formatProblems([
        { kind: "console", detail: "Hydration failed" },
        { kind: "exception", detail: "TypeError" },
      ]),
    ).toBe("[console] Hydration failed\n[exception] TypeError");
  });

  it("異常が無ければ空文字を返す", () => {
    expect(formatProblems([])).toBe("");
  });
});
