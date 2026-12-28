import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { text } from "node:stream/consumers";
import { context, logs, metrics, propagation, trace } from "@opentelemetry/api";
import { CompositePropagator } from "@opentelemetry/core";
import type { NodeSDK } from "@opentelemetry/sdk-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ignoreRequestHook: vi.fn<(request: { origin: string }) => boolean>(),
  start: vi.fn(),
  nodeSdk: vi.fn(),
  undiciInstrumentation: vi.fn(),
}));

function MockNodeSdk() {
  return { start: mocks.start };
}

function MockUndiciInstrumentation(config: {
  ignoreRequestHook: (request: { origin: string }) => boolean;
}) {
  mocks.ignoreRequestHook.mockImplementation(config.ignoreRequestHook);

  return {};
}

vi.mock("@opentelemetry/sdk-node", () => ({
  NodeSDK: mocks.nodeSdk,
}));

vi.mock("@opentelemetry/instrumentation-undici", () => ({
  UndiciInstrumentation: mocks.undiciInstrumentation,
}));

import { passThroughOrigin } from "../../vitest.setup.msw";
import { getSignalEndpoint, OtelSignal } from "./initialize.server";
import { createOtlpLogSink } from "./otlp-log-sink.server";

/** 受け取った要求 1 件。 */
type Received = Readonly<{ path: string | undefined; headers: IncomingHttpHeaders; body: string }>;

let servers: Server[] = [];
let startedSdks: NodeSDK[] = [];

/** 届いた要求を溜める本物のサーバーを立てる。 */
async function startReceiver(): Promise<{ origin: string; received: Received[] }> {
  const received: Received[] = [];
  const server = createServer(async (request, response) => {
    received.push({ path: request.url, headers: request.headers, body: await text(request) });
    response.setHeader("content-type", "application/json").end("{}");
  }).listen(0, "127.0.0.1");

  servers.push(server);
  await once(server, "listening");

  const address = server.address();

  if (address === null || typeof address === "string") {
    throw new Error("TCP の待ち受けになっていません");
  }

  const origin = `http://127.0.0.1:${address.port}`;
  passThroughOrigin(origin);

  return { origin, received };
}

/** SDK と Undici 計装を、偽物から本物へ切り替える。 */
async function useRealSdk(): Promise<void> {
  const sdkNode =
    await vi.importActual<typeof import("@opentelemetry/sdk-node")>("@opentelemetry/sdk-node");
  const undici = await vi.importActual<typeof import("@opentelemetry/instrumentation-undici")>(
    "@opentelemetry/instrumentation-undici",
  );

  mocks.nodeSdk.mockImplementation(function createSdk(
    config: ConstructorParameters<typeof sdkNode.NodeSDK>[0],
  ) {
    const sdk = new sdkNode.NodeSDK(config);
    startedSdks.push(sdk);

    return sdk;
  });
  mocks.undiciInstrumentation.mockImplementation(function createInstrumentation(
    config: ConstructorParameters<typeof undici.UndiciInstrumentation>[0],
  ) {
    return new undici.UndiciInstrumentation(config);
  });
}

/** SDK を終わらせ、溜まった分を送り切らせる。 */
async function shutDownSdks(): Promise<void> {
  const sdks = startedSdks;
  startedSdks = [];

  await Promise.all(sdks.map(async (sdk) => sdk.shutdown()));
}

/** 計装が差し込んだものを外す。SDK を終わらせても計装は残る。 */
function disableInstrumentations(): void {
  for (const [config] of mocks.nodeSdk.mock.calls) {
    for (const instrumentation of config.instrumentations) {
      instrumentation.disable?.();
    }
  }
}

async function closeServers(): Promise<void> {
  const closing = servers;
  servers = [];

  await Promise.all(
    closing.map(async (server) => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    }),
  );
}

/** その signal の送信先へ届いた本文を、1 件ずつ読む。 */
function bodiesAt(received: readonly Received[], path: string): unknown[] {
  return received
    .filter((request) => request.path === path)
    .map(({ body }): unknown => JSON.parse(body));
}

afterEach(async () => {
  try {
    await shutDownSdks();
  } finally {
    disableInstrumentations();
    for (const api of [trace, metrics, logs, context, propagation]) {
      api.disable();
    }
    vi.unstubAllEnvs();
    await closeServers();
  }
});

describe("initializeObservability", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.start.mockReset();
    mocks.nodeSdk.mockReset();
    mocks.nodeSdk.mockImplementation(MockNodeSdk);
    mocks.ignoreRequestHook.mockReset();
    mocks.undiciInstrumentation.mockReset();
    mocks.undiciInstrumentation.mockImplementation(MockUndiciInstrumentation);
  });

  // ----- 正常系 -----
  it("すべての signal が無効なら SDK を構築しない", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: false,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    expect(mocks.nodeSdk).not.toHaveBeenCalled();
  });

  it("trace が有効なら SDK を一度だけ開始する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });
    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    expect(mocks.nodeSdk).toHaveBeenCalledTimes(1);
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("trace が有効なら trace exporter だけを構成に載せる", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    const config = mocks.nodeSdk.mock.calls[0]?.[0];
    expect(config.traceExporter).toBeDefined();
    expect(config.metricReaders).toEqual([]);
    expect(config.logRecordProcessors).toEqual([]);
  });

  it("W3C TraceContext と Baggage を合成した propagator を載せる", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    expect(mocks.nodeSdk.mock.calls[0]?.[0].textMapPropagator).toBeInstanceOf(CompositePropagator);
  });

  it("受信計装と Undici 計装の 2 本を登録する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    expect(mocks.nodeSdk.mock.calls[0]?.[0].instrumentations).toHaveLength(2);
    expect(mocks.undiciInstrumentation).toHaveBeenCalledWith({
      requireParentforSpans: true,
      ignoreRequestHook: expect.any(Function),
    });
  });

  it("許可 origin にだけ trace context を注入する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });

    expect(mocks.ignoreRequestHook({ origin: "https://api.example.test" })).toBe(false);
    expect(mocks.ignoreRequestHook({ origin: "https://api.example.test:8443" })).toBe(true);
    expect(mocks.ignoreRequestHook({ origin: "https://idp.example.test" })).toBe(true);
  });

  it("許可 origin が複数あればいずれにも注入する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test", "https://media.example.test"],
    });

    expect(mocks.ignoreRequestHook({ origin: "https://api.example.test" })).toBe(false);
    expect(mocks.ignoreRequestHook({ origin: "https://media.example.test" })).toBe(false);
    expect(mocks.ignoreRequestHook({ origin: "https://idp.example.test" })).toBe(true);
  });

  it("metrics と logs だけが有効でも SDK を開始する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: false,
      metricsEnabled: true,
      logsEnabled: true,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
    });

    expect(mocks.nodeSdk).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledOnce();

    const config = mocks.nodeSdk.mock.calls[0]?.[0];
    expect(config).not.toHaveProperty("traceExporter");
    expect(config.metricReaders).toHaveLength(1);
    expect(config.logRecordProcessors).toHaveLength(1);
    expect(mocks.undiciInstrumentation).toHaveBeenCalledOnce();
  });

  it("metrics だけが有効でも SDK を開始する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: false,
      metricsEnabled: true,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
    });

    expect(mocks.nodeSdk).toHaveBeenCalledOnce();
  });

  it("logs だけが有効でも SDK を開始する", async () => {
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: false,
      metricsEnabled: false,
      logsEnabled: true,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
    });

    expect(mocks.nodeSdk).toHaveBeenCalledOnce();
  });

  it("trace・計測・ログを、service 名を付けてそれぞれの送信先へ届ける", async () => {
    await useRealSdk();
    const collector = await startReceiver();
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: collector.origin,
      tracesEnabled: true,
      metricsEnabled: true,
      logsEnabled: true,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
    });
    trace.getTracer("test").startSpan("app span").end();
    metrics.getMeter("test").createCounter("app.counter").add(1);
    logs.getLogger("test").emit({ body: "app log", attributes: { requestId: "r-1" } });
    await shutDownSdks();

    const resource = {
      attributes: expect.arrayContaining([
        { key: "service.name", value: { stringValue: "test-service" } },
      ]),
    };

    expect(bodiesAt(collector.received, "/v1/traces")).toContainEqual({
      resourceSpans: [
        expect.objectContaining({
          resource: expect.objectContaining(resource),
          scopeSpans: [
            expect.objectContaining({ spans: [expect.objectContaining({ name: "app span" })] }),
          ],
        }),
      ],
    });
    expect(bodiesAt(collector.received, "/v1/metrics")).toContainEqual({
      resourceMetrics: [
        expect.objectContaining({
          resource: expect.objectContaining(resource),
          scopeMetrics: expect.arrayContaining([
            expect.objectContaining({
              metrics: [expect.objectContaining({ name: "app.counter" })],
            }),
          ]),
        }),
      ],
    });
    expect(bodiesAt(collector.received, "/v1/logs")).toContainEqual({
      resourceLogs: [
        expect.objectContaining({
          resource: expect.objectContaining(resource),
          scopeLogs: [
            expect.objectContaining({
              logRecords: [
                expect.objectContaining({
                  body: { stringValue: "app log" },
                  attributes: [{ key: "requestId", value: { stringValue: "r-1" } }],
                }),
              ],
            }),
          ],
        }),
      ],
    });
  });

  it.each([
    { signal: "trace", path: "/v1/traces", enabled: { tracesEnabled: true } },
    { signal: "計測", path: "/v1/metrics", enabled: { metricsEnabled: true } },
    { signal: "ログ", path: "/v1/logs", enabled: { logsEnabled: true } },
  ])("$signal だけが有効なら、ほかの 2 つを標準の送信先へも送らない", async ({ path, enabled }) => {
    await useRealSdk();
    const collector = await startReceiver();
    for (const signal of ["TRACES", "METRICS", "LOGS"]) {
      vi.stubEnv(`OTEL_${signal}_EXPORTER`, "otlp");
      vi.stubEnv(`OTEL_EXPORTER_OTLP_${signal}_PROTOCOL`, "http/json");
      vi.stubEnv(
        `OTEL_EXPORTER_OTLP_${signal}_ENDPOINT`,
        `${collector.origin}/v1/${signal.toLowerCase()}`,
      );
    }
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: collector.origin,
      tracesEnabled: false,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
      ...enabled,
    });
    trace.getTracer("test").startSpan("app span").end();
    metrics.getMeter("test").createCounter("app.counter").add(1);
    logs.getLogger("test").emit({ body: "app log" });
    await shutDownSdks();

    expect(new Set(collector.received.map((request) => request.path))).toEqual(new Set([path]));
  });

  it("trace を無効にしても span を記録し、その trace をログに載せる", async () => {
    await useRealSdk();
    const collector = await startReceiver();
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: collector.origin,
      tracesEnabled: false,
      metricsEnabled: false,
      logsEnabled: true,
      serviceName: "test-service",
      tracePropagationOrigins: ["https://api.example.test"],
    });
    const spanContext = trace.getTracer("test").startActiveSpan("app span", (span) => {
      createOtlpLogSink("test-service")({ level: "info", message: "app log", fields: {} });
      expect(span.isRecording()).toBe(true);
      span.end();

      return span.spanContext();
    });
    await shutDownSdks();

    expect(collector.received.map((request) => request.path)).toEqual(["/v1/logs"]);
    expect(JSON.parse(collector.received[0]?.body ?? "")).toMatchObject({
      resourceLogs: [
        {
          scopeLogs: [
            { logRecords: [{ traceId: spanContext.traceId, spanId: spanContext.spanId }] },
          ],
        },
      ],
    });
  });

  it("囲んでいる span の trace と Baggage を、許可 origin への要求にだけ付ける", async () => {
    await useRealSdk();
    const collector = await startReceiver();
    const allowed = await startReceiver();
    const other = await startReceiver();
    const { initializeObservability } = await import("./initialize.server");

    initializeObservability({
      otlpEndpoint: collector.origin,
      tracesEnabled: true,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "test-service",
      tracePropagationOrigins: [`${allowed.origin}/v1`],
    });
    const baggage = propagation.setBaggage(
      context.active(),
      propagation.createBaggage({ tenant: { value: "t-1" } }),
    );
    const traceId = await trace
      .getTracer("test")
      .startActiveSpan("app span", {}, baggage, async (span) => {
        await (await fetch(`${allowed.origin}/v1/items`)).text();
        await (await fetch(`${other.origin}/token`)).text();
        span.end();

        return span.spanContext().traceId;
      });

    expect(allowed.received[0]?.headers["traceparent"]).toMatch(
      new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`),
    );
    expect(allowed.received[0]?.headers["baggage"]).toBe("tenant=t-1");
    expect(other.received).toHaveLength(1);
    expect(other.received[0]?.headers).not.toHaveProperty("traceparent");
    expect(other.received[0]?.headers).not.toHaveProperty("baggage");
  });
});

describe("getSignalEndpoint", () => {
  // ----- 正常系 -----
  it("signal ごとの送信先を組み立てる", () => {
    expect(getSignalEndpoint("https://otel.example.test", OtelSignal.TRACES)).toBe(
      "https://otel.example.test/v1/traces",
    );
    expect(getSignalEndpoint("https://otel.example.test", OtelSignal.METRICS)).toBe(
      "https://otel.example.test/v1/metrics",
    );
    expect(getSignalEndpoint("https://otel.example.test", OtelSignal.LOGS)).toBe(
      "https://otel.example.test/v1/logs",
    );
  });

  it("末尾のスラッシュを重ねない", () => {
    expect(getSignalEndpoint("https://otel.example.test/", OtelSignal.TRACES)).toBe(
      "https://otel.example.test/v1/traces",
    );
  });
});
