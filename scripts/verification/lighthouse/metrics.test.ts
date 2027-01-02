import defaultConfig from "lighthouse/core/config/default-config.js";
import { describe, expect, it, vi } from "vitest";

import type { ObservedPaint } from "./budget";
import {
  type Attempt,
  aggregate,
  METRIC_AUDITS,
  measureWithRetry,
  median,
  paintAtMedian,
  readMetrics,
  readPaint,
} from "./metrics";

/** LHR の、判定に要る部分だけを組み立てる。 */
function lhr(values: { lcp?: number; cls?: number; tbt?: number } = {}): Record<string, unknown> {
  return {
    requestedUrl: "http://127.0.0.1:3300/",
    finalDisplayedUrl: "http://127.0.0.1:3300/",
    audits: {
      "largest-contentful-paint": { numericValue: values.lcp ?? 1200 },
      "cumulative-layout-shift": { numericValue: values.cls ?? 0.02 },
      "total-blocking-time": { numericValue: values.tbt ?? 40 },
    },
  };
}

describe("readMetrics", () => {
  // ----- 正常系 -----
  it("LCP / CLS / TBT を取り出す", () => {
    expect(readMetrics(lhr({ lcp: 2100, cls: 0.05, tbt: 120 }))).toEqual({
      lcpMs: 2100,
      clsScore: 0.05,
      tbtMs: 120,
    });
  });

  it("0 の指標もそのまま読む", () => {
    expect(readMetrics(lhr({ cls: 0 })).clsScore).toBe(0);
  });

  it("開いた画面が検索条件だけを変えても、パスの綴りが違っても読む", () => {
    const report = {
      ...lhr({ lcp: 900 }),
      requestedUrl: "http://127.0.0.1:3300/この経路",
      finalDisplayedUrl: `http://127.0.0.1:3300/${encodeURIComponent("この経路")}?page=1`,
    };

    expect(readMetrics(report).lcpMs).toBe(900);
  });

  // ----- 異常系 -----
  it("計測そのものが失敗していれば、符牒と説明の両方を添えて落ちる", () => {
    expect(() =>
      readMetrics({
        ...lhr(),
        runtimeError: { code: "NO_FCP", message: "描画されませんでした" },
      }),
    ).toThrow("NO_FCP 描画されませんでした");
  });

  it.each([
    ["別のパス", "http://127.0.0.1:3300/login?returnUrl=%2F"],
    ["別のサーバの同じパス", "http://127.0.0.1:3301/"],
  ])(
    "%sへ送られていれば、指標が揃っていても、送られた先を言って落ちる",
    (_where, finalDisplayedUrl) => {
      expect(() => readMetrics({ ...lhr(), finalDisplayedUrl })).toThrow(
        `別の画面へ送られました: ${finalDisplayedUrl}`,
      );
    },
  );

  it.each([undefined, "", "about"])(
    "開き終えた場所が読めなければ（%j）、指標が揃っていても落ちる",
    (finalDisplayedUrl) => {
      expect(() => readMetrics({ ...lhr(), finalDisplayedUrl })).toThrow(
        "開き終えた場所が分かりません",
      );
    },
  );

  it("指標が欠けていれば、どの audit が無いかを言って落ちる", () => {
    expect(() => readMetrics({ ...lhr(), audits: {} })).toThrow("largest-contentful-paint");
  });

  it("指標が数値でなければ、その audit を指して落ちる", () => {
    expect(() =>
      readMetrics({
        ...lhr(),
        audits: { "largest-contentful-paint": { numericValue: null } },
      }),
    ).toThrow("largest-contentful-paint");
  });

  it("指標が負であれば、その audit を指して落ちる", () => {
    expect(() => readMetrics(lhr({ lcp: -1 }))).toThrow("largest-contentful-paint");
  });

  it("LHR の形そのものが違えば落ちる", () => {
    expect(() => readMetrics({})).toThrow();
  });
});

describe("METRIC_AUDITS", () => {
  it("どれも、入っている Lighthouse が性能の計測で動かす audit である", () => {
    const performance = defaultConfig.categories?.["performance"];

    expect(performance?.auditRefs.map(({ id }) => id)).toEqual(
      expect.arrayContaining([...METRIC_AUDITS]),
    );
  });
});

describe("readPaint", () => {
  const TIMES = {
    details: {
      type: "debugdata",
      items: [
        { observedFirstContentfulPaint: 257, observedLargestContentfulPaint: 550 },
        { lcpInvalidated: false },
      ],
    },
  };
  const BREAKDOWN = { type: "table", items: [{ subpart: "timeToFirstByte", duration: 23 }] };

  /** 実測の時刻と、対象の要素の記録を持つ LHR を組み立てる。 */
  function painted(node?: Record<string, unknown>): unknown {
    return {
      audits: {
        metrics: TIMES,
        "lcp-breakdown-insight": {
          details: { type: "list", items: node === undefined ? [BREAKDOWN] : [BREAKDOWN, node] },
        },
      },
    };
  }

  // ----- 正常系 -----
  it("実測の 2 つの時刻と、対象の要素を取り出す", () => {
    const node = { type: "node", path: "1,HTML,1,BODY,1,DD", selector: "dl.grid > dd" };

    expect(readPaint(painted(node))).toEqual({ fcpMs: 257, lcpMs: 550, element: "dl.grid > dd" });
  });

  it("Lighthouse 13.6.0 が書き出した結果から、時刻と要素を取り出す", () => {
    const report = {
      lighthouseVersion: "13.6.0",
      audits: {
        metrics: {
          id: "metrics",
          title: "Metrics",
          description: "Collects all available metrics.",
          score: 1,
          scoreDisplayMode: "informative",
          numericValue: 3632,
          numericUnit: "millisecond",
          details: {
            type: "debugdata",
            items: [
              {
                firstContentfulPaint: 1062,
                largestContentfulPaint: 1062,
                interactive: 3632,
                totalBlockingTime: 173,
                observedFirstPaint: 171,
                observedFirstContentfulPaint: 171,
                observedFirstContentfulPaintTs: 490888438,
                observedLargestContentfulPaint: 171,
                observedLargestContentfulPaintTs: 490888438,
                observedLoad: 229,
              },
              { lcpInvalidated: false },
            ],
          },
        },
        "lcp-breakdown-insight": {
          id: "lcp-breakdown-insight",
          title: "LCP breakdown",
          score: 1,
          scoreDisplayMode: "informative",
          metricSavings: { LCP: 0 },
          details: {
            type: "list",
            items: [
              {
                type: "table",
                headings: [
                  { key: "label", valueType: "text", label: "Subpart" },
                  { key: "duration", valueType: "ms", label: "Duration" },
                ],
                items: [
                  { subpart: "timeToFirstByte", label: "Time to first byte", duration: 10.327 },
                  {
                    subpart: "elementRenderDelay",
                    label: "Element render delay",
                    duration: 161.009,
                  },
                ],
              },
              {
                type: "node",
                lhId: "page-0-A",
                path: "1,HTML,1,BODY,3,DIV,3,HEADER,0,DIV,3,A",
                selector: "div.flex > header.print-hidden > div.mx-auto > a.font-brand",
                boundingRect: { top: 16, bottom: 40, left: 72, right: 289, width: 217, height: 24 },
                nodeLabel: "nextjs-boilerplate",
              },
            ],
          },
          guidanceLevel: 3,
        },
      },
    };

    expect(readPaint(report)).toEqual({
      fcpMs: 171,
      lcpMs: 171,
      element: "div.flex > header.print-hidden > div.mx-auto > a.font-brand",
    });
  });

  it("入力欄の内側の要素なら、入力欄の名前を前に付ける", () => {
    const node = {
      type: "node",
      path: "1,DIV,1,INPUT,a,#document-fragment,0,DIV",
      selector: "div",
    };

    expect(readPaint(painted(node))?.element).toBe("input > div");
  });

  it("部品の内側にさらに部品があれば、一番外の部品の名前を前に付ける", () => {
    const node = {
      type: "node",
      path: "1,X-CARD,a,#document-fragment,0,INPUT,a,#document-fragment,0,DIV",
      selector: "div",
    };

    expect(readPaint(painted(node))?.element).toBe("x-card > div");
  });

  it.each([
    ["印の前に何も無い", ",a,#document-fragment,0,DIV"],
    ["印の前が要素の名前でない", "1,DIV,1,a,#document-fragment,0,DIV"],
    ["長い名前が続くだけで、印が無い", "A".repeat(500_000)],
    ["印の前に、名前でない長い並びがある", `${"A".repeat(500_000)}!,a,#document-fragment`],
  ])("%s なら、要素の名前だけを取り出す", (_, path) => {
    expect(readPaint(painted({ type: "node", path, selector: "div" }))?.element).toBe("div");
  });

  it("要素の位置が無くても、要素の名前は取り出す", () => {
    expect(readPaint(painted({ type: "node", selector: "h1" }))?.element).toBe("h1");
  });

  // ----- 異常系 -----
  it.each([
    ["要素の記録が無い", painted()],
    ["要素に名前が無い", painted({ type: "node" })],
    ["要素の audit が無い", { audits: { metrics: TIMES } }],
  ])("%s なら、時刻だけを返す", (_, report) => {
    expect(readPaint(report)).toEqual({ fcpMs: 257, lcpMs: 550, element: null });
  });

  it.each([
    ["LHR の形でない", []],
    ["実測の audit が無い", { audits: {} }],
    ["実測の行が無い", { audits: { metrics: { details: { items: [] } } } }],
    [
      "片方の時刻が無い",
      { audits: { metrics: { details: { items: [{ observedFirstContentfulPaint: 257 }] } } } },
    ],
  ])("%s なら、落とさずに null を返す", (_, report) => {
    expect(readPaint(report)).toBeNull();
  });
});

describe("measureWithRetry", () => {
  const traceError = {
    ...lhr(),
    runtimeError: { code: "NO_NAVSTART", message: "起点がありません" },
  };
  const otherError = { ...lhr(), runtimeError: { code: "NO_FCP", message: "NO_NAVSTART" } };

  it("初回が成功したらその値を返し、再試行しない", async () => {
    const attempt = vi.fn(async () => readMetrics(lhr()));
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).resolves.toEqual(readMetrics(lhr()));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("トレース以外の失敗も一度は再試行する", async () => {
    const attempt = vi
      .fn(async () => readMetrics(lhr()))
      .mockRejectedValueOnce(new Error("起動失敗"));
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).resolves.toEqual(readMetrics(lhr()));
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledExactlyOnceWith(new Error("起動失敗"));
  });

  it("別の画面へ送られた試行を捨て、次の試行の指標だけを返す", async () => {
    const sentAway = { ...lhr({ lcp: 10 }), finalDisplayedUrl: "http://127.0.0.1:3300/login" };
    const success = lhr({ lcp: 2345 });
    const reports = [sentAway, success];
    const attempt = vi.fn(async () => readMetrics(reports.shift()));

    await expect(measureWithRetry(attempt, vi.fn())).resolves.toEqual(readMetrics(success));
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("二度とも別の画面へ送られたら、三度目を測らずに落ちる", async () => {
    const sentAway = { ...lhr(), finalDisplayedUrl: "http://127.0.0.1:3300/login" };
    const attempt = vi.fn(async () => readMetrics(sentAway));

    await expect(measureWithRetry(attempt, vi.fn())).rejects.toThrow("別の画面へ送られました");
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("NO_NAVSTART が二度続いたときだけ三度目を測り、成功した指標だけを返す", async () => {
    const success = lhr({ lcp: 2345 });
    const reports = [traceError, traceError, success];
    const attempt = vi.fn(async () => readMetrics(reports.shift()));
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).resolves.toEqual(readMetrics(success));
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("NO_NAVSTART が二度続いた後に別の原因で失敗したら三度目の例外をそのまま返す", async () => {
    const lastFailure = new Error("ブラウザが終了しました");
    const attempt = vi
      .fn(async () => readMetrics(traceError))
      .mockImplementationOnce(async () => readMetrics(traceError))
      .mockImplementationOnce(async () => readMetrics(traceError))
      .mockRejectedValueOnce(lastFailure);
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).rejects.toBe(lastFailure);
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("三度とも起点を失ったら失敗を隠さず符牒と説明を残す", async () => {
    const attempt = vi.fn(async () => readMetrics(traceError));
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).rejects.toThrow(
      "NO_NAVSTART 起点がありません",
    );
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "初回の符牒が違う", reports: [otherError, traceError], reason: "NO_NAVSTART 起点" },
    { name: "再試行の符牒が違う", reports: [traceError, otherError], reason: "NO_FCP NO_NAVSTART" },
    { name: "両方とも別の失敗", reports: [otherError, otherError], reason: "NO_FCP NO_NAVSTART" },
    { name: "初回の結果が無い", reports: [undefined, traceError], reason: "NO_NAVSTART 起点" },
    { name: "再試行の結果が壊れた", reports: [traceError, {}], reason: "requestedUrl" },
  ])("$name ときは二度目の失敗で打ち切る", async ({ reports, reason }) => {
    const attempt = vi.fn(async () => readMetrics(reports.shift()));
    const onRetry = vi.fn();

    await expect(measureWithRetry(attempt, onRetry)).rejects.toThrow(reason);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("median", () => {
  // ----- 正常系 -----
  it("奇数個なら真ん中を返す", () => {
    expect(median([300, 100, 200])).toBe(200);
  });

  it("偶数個なら小さい側を返す", () => {
    expect(median([100, 200, 300, 400])).toBe(200);
  });

  it("1 つだけならそれを返す", () => {
    expect(median([42])).toBe(42);
  });

  it("極端に遅い 1 回に引きずられない", () => {
    expect(median([100, 110, 9000])).toBe(110);
  });

  // ----- 異常系 -----
  it("試行が 1 つも無ければ落ちる", () => {
    expect(() => median([])).toThrow("試行が 1 つもありません");
  });
});

describe("aggregate", () => {
  // ----- 正常系 -----
  it("指標ごとに独立して中央値を採る", () => {
    expect(
      aggregate([
        { lcpMs: 3000, clsScore: 0.01, tbtMs: 50 },
        { lcpMs: 1000, clsScore: 0.3, tbtMs: 200 },
        { lcpMs: 2000, clsScore: 0.02, tbtMs: 10 },
      ]),
    ).toEqual({ lcpMs: 2000, clsScore: 0.02, tbtMs: 50 });
  });

  // ----- 異常系 -----
  it("試行が 1 つも無ければ、中央値を採る側の理由で落ちる", () => {
    expect(() => aggregate([])).toThrow("試行が 1 つもありません");
  });
});

describe("paintAtMedian", () => {
  /** 試行 1 回ぶん。 */
  function attempt(lcpMs: number, paint: ObservedPaint | null): Attempt {
    return { values: { lcpMs, clsScore: 0, tbtMs: 40 }, paint };
  }

  /** 最大の描画の時刻だけが違う実測。 */
  function paintedAt(lcpMs: number): ObservedPaint {
    return { fcpMs: 180, lcpMs, element: "h1" };
  }

  // ----- 正常系 -----
  it("LCP が中央値だった試行の実測を返す", () => {
    const attempts = [
      attempt(4200, paintedAt(530)),
      attempt(1100, paintedAt(180)),
      attempt(3900, paintedAt(460)),
    ];

    expect(paintAtMedian(attempts)).toEqual(paintedAt(460));
  });

  it("中央値の試行が複数あれば、先に測った方を返す", () => {
    const attempts = [
      attempt(1100, paintedAt(180)),
      attempt(1100, paintedAt(190)),
      attempt(4200, paintedAt(530)),
    ];

    expect(paintAtMedian(attempts)).toEqual(paintedAt(180));
  });

  // ----- 異常系 -----
  it("中央値の試行の実測が無ければ、ほかの試行の値で埋めない", () => {
    const attempts = [
      attempt(4200, paintedAt(530)),
      attempt(1100, paintedAt(180)),
      attempt(3900, null),
    ];

    expect(paintAtMedian(attempts)).toBeNull();
  });
});
