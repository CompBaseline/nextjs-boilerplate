// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serialize: vi.fn(),
  instrumentation: vi.fn<(config: unknown, created: { disable: () => void }) => void>(),
}));

vi.mock("@opentelemetry/otlp-transformer", () => ({
  JsonTraceSerializer: { serializeRequest: mocks.serialize },
}));

vi.mock("@opentelemetry/instrumentation-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@opentelemetry/instrumentation-fetch")>();

  return {
    ...actual,
    FetchInstrumentation: class extends actual.FetchInstrumentation {
      constructor(config: ConstructorParameters<typeof actual.FetchInstrumentation>[0]) {
        super(config);
        mocks.instrumentation(config, this);
      }
    },
  };
});

import { context, ProxyTracerProvider, propagation, ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { BatchSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { z } from "zod";
import { serveJson } from "../../../../vitest.setup.msw";

const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";
const DOCUMENT_SPAN_ID = "b7ad6b7169203331";
const TRACEPARENT = `00-${TRACE_ID}-${DOCUMENT_SPAN_ID}-01`;

/** 中継が受け取る OTLP JSON のうち、ここで確かめる項目。 */
const OTLP_BODY = z.object({
  resourceSpans: z.array(
    z.object({
      scopeSpans: z.array(
        z.object({
          spans: z.array(
            z.object({
              name: z.string(),
              traceId: z.string(),
              spanId: z.string(),
              parentSpanId: z.string().optional(),
              attributes: z.array(z.object({ key: z.string(), value: z.unknown() })),
            }),
          ),
        }),
      ),
    }),
  ),
});

type SentSpan = z.infer<
  typeof OTLP_BODY
>["resourceSpans"][number]["scopeSpans"][number]["spans"][number];

const sendBeacon = vi.fn<(url: string, body: Blob) => boolean>();

/** 立ち上げ済みかを覚えるので、1 件ごとに読み直す。 */
async function load(): Promise<typeof import("./browser-tracer")> {
  return import("./browser-tracer");
}

/** 画面が隠れたことにする。 */
function hideDocument(): void {
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** 中継へ送られた本文を、送信ごとの span の一覧として読む。 */
async function sentBatches(): Promise<SentSpan[][]> {
  return Promise.all(
    sendBeacon.mock.calls.map(async ([, body]) =>
      OTLP_BODY.parse(JSON.parse(await body.text())).resourceSpans.flatMap(({ scopeSpans }) =>
        scopeSpans.flatMap(({ spans }) => spans),
      ),
    ),
  );
}

/** 計装した要求を 1 件出し、その span が閉じるまで待って、サーバーへ届いた要求を返す。 */
async function sendRequest(path: string): Promise<Request | undefined> {
  const requests = serveJson(`${location.origin}${path.split("?")[0]}`, {});
  const ended = vi.spyOn(BatchSpanProcessor.prototype, "onEnd");

  await (await fetch(new URL(path, location.origin))).text();
  await vi.waitFor(
    () => {
      expect(ended).toHaveBeenCalled();
    },
    { timeout: 4000 },
  );

  return requests[0];
}

/** 画面を 1 度だけ隠し、中継へ届いた span を読む。 */
async function leaveDocument(): Promise<SentSpan[]> {
  hideDocument();
  await vi.waitFor(() => {
    expect(sendBeacon).toHaveBeenCalled();
  });

  return (await sentBatches()).flat();
}

/** 大域に登録された、本物の provider を取り出す。 */
function registeredProvider(): TracerProvider {
  const proxy = trace.getTracerProvider();
  const provider = proxy instanceof ProxyTracerProvider ? proxy.getDelegate() : proxy;

  if (!(provider instanceof TracerProvider)) {
    throw new Error("provider が登録されていない");
  }

  return provider;
}

/** 立ち上げ時に渡された、span を名づけるフックを呼び、付いた名前を返す。 */
function nameSpan(request: Request | RequestInit, result: unknown): string | undefined {
  const config: unknown = mocks.instrumentation.mock.calls[0]?.[0];
  const hook =
    typeof config === "object" && config !== null && "applyCustomAttributesOnSpan" in config
      ? config.applyCustomAttributesOnSpan
      : undefined;

  if (typeof hook !== "function") {
    throw new Error("span を名づけるフックが渡されていない");
  }

  const updateName = vi.fn<(name: string) => void>();
  hook({ updateName, setAttribute: vi.fn() }, request, result);

  return updateName.mock.calls[0]?.[0];
}

const originalFetch = globalThis.fetch;

let listeners: (() => void)[] = [];

afterEach(async () => {
  try {
    await registeredProvider().shutdown();
  } finally {
    for (const [, created] of mocks.instrumentation.mock.calls) {
      created.disable();
    }
    globalThis.fetch = originalFetch;
    for (const remove of listeners) {
      remove();
    }
    listeners = [];
    trace.disable();
    context.disable();
    propagation.disable();
    Reflect.deleteProperty(document, "visibilityState");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

beforeEach(async () => {
  vi.resetModules();

  // production は畳む口を持たないので、登録そのものをここで捕まえて afterEach で外す。
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((type, handler, options) => {
    add(type, handler, options);
    listeners.push(() => {
      document.removeEventListener(type, handler, options);
    });
  });

  const { JsonTraceSerializer } = await vi.importActual<
    typeof import("@opentelemetry/otlp-transformer")
  >("@opentelemetry/otlp-transformer");
  mocks.serialize.mockReset().mockImplementation(JsonTraceSerializer.serializeRequest);
  mocks.instrumentation.mockReset();
  sendBeacon.mockReset().mockReturnValue(true);
  vi.stubGlobal("navigator", { sendBeacon });
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("startBrowserTracing", () => {
  // ----- 正常系 -----
  it("要求を span にし、画面を組んだ要求の子として中継へ送る", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    await sendRequest("/api/docs?first=20");
    const [span] = await leaveDocument();

    expect(sendBeacon.mock.calls[0]?.[0]).toBe("/api/telemetry/traces");
    expect(sendBeacon.mock.calls[0]?.[1].type).toBe("application/json");
    expect(span).toMatchObject({ traceId: TRACE_ID, parentSpanId: DOCUMENT_SPAN_ID });
  });

  it("要求に traceparent を付け、サーバーの span をブラウザの span の子にできる", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    const request = await sendRequest("/api/docs");
    const [span] = await leaveDocument();

    expect(request?.headers.get("traceparent")).toBe(`00-${TRACE_ID}-${span?.spanId}-01`);
  });

  it("span を要求の方式とパスで名づけ、クエリを名前に載せない", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    await sendRequest("/api/docs?first=20");
    const [span] = await leaveDocument();

    expect(span?.name).toBe("GET /api/docs");
    expect(span?.attributes).toContainEqual({
      key: "url.path",
      value: { stringValue: "/api/docs" },
    });
  });

  it("1 回の送信に載せる span を 32 件までにする", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);
    const tracer = trace.getTracer("test");

    for (let index = 0; index < 33; index += 1) {
      tracer.startSpan(`span ${index}`).end();
    }
    hideDocument();

    await vi.waitFor(async () => {
      expect((await sentBatches()).map((spans) => spans.length)).toEqual([32, 1]);
    });
  });

  it("何も囲まれていないとき、画面を組んだ要求を親にする", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    expect(trace.getSpanContext(context.active())).toMatchObject({
      traceId: TRACE_ID,
      spanId: DOCUMENT_SPAN_ID,
      traceFlags: 1,
    });
  });

  it("囲まれている間は、その内側の文脈を親にする", async () => {
    const inner = trace.setSpanContext(ROOT_CONTEXT, {
      traceId: "11111111111111111111111111111111",
      spanId: "2222222222222222",
      traceFlags: 1,
    });
    (await load()).startBrowserTracing(TRACEPARENT);

    expect(context.with(inner, () => context.active())).toBe(inner);
  });

  it("要求先を Request からも応答からも読む", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    expect(nameSpan(new Request("http://localhost/api/docs?first=20"), undefined)).toBe(
      "GET /api/docs",
    );
    expect(nameSpan({ method: "POST" }, { url: "http://localhost/api/telemetry" })).toBe(
      "POST /api/telemetry",
    );
  });

  it("方式を名乗らない要求を GET として名づける", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    expect(nameSpan({}, { url: "http://localhost/docs/42?_rsc=abc" })).toBe("GET /docs/42");
  });

  it("画面が見えている間は送り切らない", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);
    trace.getTracer("test").startSpan("span").end();
    const flush = vi.spyOn(registeredProvider(), "forceFlush");

    document.dispatchEvent(new Event("visibilitychange"));

    expect(flush).not.toHaveBeenCalled();
  });

  it("2 度目の呼び出しでは何もせず、1 件の要求を 1 本の span にする", async () => {
    const tracing = await load();

    tracing.startBrowserTracing(TRACEPARENT);
    tracing.startBrowserTracing(TRACEPARENT);

    await sendRequest("/api/docs");

    expect(await leaveDocument()).toHaveLength(1);
    expect(mocks.instrumentation).toHaveBeenCalledTimes(1);
  });

  it("画面を組んだ要求が渡らないときは、新しい trace を始める", async () => {
    (await load()).startBrowserTracing(undefined);

    await sendRequest("/api/docs");
    const [span] = await leaveDocument();

    expect(context.active()).toBe(ROOT_CONTEXT);
    expect(span?.traceId).not.toBe(TRACE_ID);
    expect(span?.parentSpanId).toBeUndefined();
  });

  it("採取しない要求が組んだ画面では、採取しないまま trace をつなぎ、span を送らない", async () => {
    (await load()).startBrowserTracing(`00-${TRACE_ID}-${DOCUMENT_SPAN_ID}-00`);
    const span = trace.getTracer("test").startSpan("span");
    span.end();
    await registeredProvider().forceFlush();

    expect(span.spanContext()).toMatchObject({ traceId: TRACE_ID, traceFlags: 0 });
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it("伝播器に Baggage を含める", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);
    const headers: Record<string, string> = {};

    propagation.inject(
      propagation.setBaggage(
        context.active(),
        propagation.createBaggage({ tenant: { value: "t-1" } }),
      ),
      headers,
    );

    expect(headers["baggage"]).toBe("tenant=t-1");
  });

  it("溜まった span を、閉じるときに送り切る", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);
    trace.getTracer("test").startSpan("span").end();

    await registeredProvider().shutdown();

    expect((await sentBatches()).flat()).toHaveLength(1);
  });

  // ----- 異常系 -----
  it.each([
    ["版が違う", `01-${TRACE_ID}-${DOCUMENT_SPAN_ID}-01`],
    ["trace の id が短い", `00-${TRACE_ID.slice(1)}-${DOCUMENT_SPAN_ID}-01`],
    ["後ろに余分が付く", `${TRACEPARENT}-00`],
  ])("形式に合わない traceparent（%s）では、根の文脈から始める", async (_, traceparent) => {
    (await load()).startBrowserTracing(traceparent);

    expect(context.active()).toBe(ROOT_CONTEXT);
  });

  it("直列化できない span を送らず、送出を終わったものとして閉じる", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);
    mocks.serialize.mockReturnValue(undefined);
    trace.getTracer("test").startSpan("span").end();

    await expect(registeredProvider().forceFlush()).resolves.toBeUndefined();
    expect(mocks.serialize).toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  it("要求先が読めないときは名づけ直さない", async () => {
    (await load()).startBrowserTracing(TRACEPARENT);

    expect(nameSpan({}, { message: "取得できない" })).toBeUndefined();
    expect(nameSpan({}, { url: "" })).toBeUndefined();
    expect(nameSpan({}, null)).toBeUndefined();
    expect(nameSpan({}, "応答ではない値")).toBeUndefined();
  });
});
