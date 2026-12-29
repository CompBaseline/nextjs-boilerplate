import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LogLevel } from "./logging/logger";

type BootSettings = Readonly<{
  mode?: "live" | "mock";
  tracesEnabled?: boolean;
  renderScreenSpansEnabled?: boolean;
  renderPartSpansEnabled?: boolean;
}>;

/** 起動の依存をすべて差し替えて、`register` を読み込む。 */
async function loadRegister({
  mode = "live",
  tracesEnabled = false,
  renderScreenSpansEnabled = false,
  renderPartSpansEnabled = false,
}: BootSettings) {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  const bootstrapConfig = vi.fn(async () => {});
  const getApiConfig = vi.fn(() => ({ baseUrl: "https://api.example.test", mode }));
  const listen = vi.fn();
  const configureRenderSpans = vi.fn();
  const runRenderSpan = vi.fn();
  vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig }));
  vi.doMock("./config/api/api.server", () => ({ getApiConfig }));
  vi.doMock("../mocks/node", () => ({ mockServer: { listen } }));
  vi.doMock("./config/observability/observability.server", () => ({
    getObservabilityConfig: () => ({
      serviceName: "Boilerplate Web",
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled,
      metricsEnabled: false,
      logsEnabled: false,
      renderScreenSpansEnabled,
      renderPartSpansEnabled,
    }),
  }));
  vi.doMock("./observability/initialize.server", () => ({ initializeObservability: vi.fn() }));
  vi.doMock("./observability/render-span", () => ({ configureRenderSpans }));
  vi.doMock("./observability/render-span-runner.server", () => ({ runRenderSpan }));
  vi.doMock("./logging/logging.server", () => ({
    getLogger: vi.fn(),
    initializeLogger: vi.fn(),
  }));
  vi.doMock("./observability/otlp-log-sink.server", () => ({ createOtlpLogSink: vi.fn() }));
  vi.doMock("./observability/trace-context.server", () => ({
    extractActiveTraceContext: vi.fn(),
  }));
  const { register } = await import("./instrumentation");

  return { register, bootstrapConfig, getApiConfig, listen, configureRenderSpans, runRenderSpan };
}

const RENDER_SPAN_RANGES = [
  { range: "none", screens: false, parts: false },
  { range: "screen", screens: true, parts: false },
  { range: "part", screens: true, parts: true },
] as const;

beforeEach(() => {
  vi.resetAllMocks();
  vi.resetModules();
  vi.unstubAllEnvs();
  // どちらもプロセス全体へ残る副作用を持つので、見ないケースでも本物を動かさない。
  vi.doMock("../mocks/node", () => ({ mockServer: { listen: vi.fn() } }));
  vi.doMock("./observability/render-span", () => ({ configureRenderSpans: vi.fn() }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("./config/bootstrap.server");
  vi.doUnmock("./config/api/api.server");
  vi.doUnmock("../mocks/node");
  vi.doUnmock("./config/observability/observability.server");
  vi.doUnmock("./observability/initialize.server");
  vi.doUnmock("./observability/render-span");
  vi.doUnmock("./observability/render-span-runner.server");
  vi.doUnmock("./logging/logging.server");
  vi.doUnmock("./observability/otlp-log-sink.server");
  vi.doUnmock("./observability/trace-context.server");
  vi.doUnmock("@opentelemetry/api");
});

describe("register", () => {
  // ----- 正常系 -----
  it("Edge runtime では Config bootstrap を呼ばない", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const bootstrapConfig = vi.fn();
    vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig }));
    const { register } = await import("./instrumentation");

    await register();

    expect(bootstrapConfig).not.toHaveBeenCalled();
  });

  it("Node.js runtime では Config bootstrap を呼ぶ", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const bootstrapConfig = vi.fn();
    const initializeObservability = vi.fn();
    const initializeLogger = vi.fn();
    const getLogger = vi.fn();
    const createOtlpLogSink = vi.fn();
    const extractActiveTraceContext = vi.fn();
    vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig }));
    vi.doMock("./config/api/api.server", () => ({
      getApiConfig: () => ({ baseUrl: "https://api.example.test/v1", mode: "live" }),
    }));
    vi.doMock("./config/observability/observability.server", () => ({
      getObservabilityConfig: () => ({
        serviceName: "Boilerplate Web",
        otlpEndpoint: "http://localhost:4318",
        tracesEnabled: false,
        metricsEnabled: false,
        logsEnabled: false,
      }),
    }));
    vi.doMock("./observability/initialize.server", () => ({ initializeObservability }));
    vi.doMock("./logging/logging.server", () => ({ getLogger, initializeLogger }));
    vi.doMock("./observability/otlp-log-sink.server", () => ({ createOtlpLogSink }));
    vi.doMock("./observability/trace-context.server", () => ({ extractActiveTraceContext }));
    const { register } = await import("./instrumentation");

    await register();

    expect(bootstrapConfig).toHaveBeenCalledOnce();
    expect(initializeObservability).toHaveBeenCalledWith({
      otlpEndpoint: "http://localhost:4318",
      tracesEnabled: false,
      metricsEnabled: false,
      logsEnabled: false,
      serviceName: "Boilerplate Web",
      tracePropagationOrigins: ["https://api.example.test/v1"],
    });
    expect(initializeLogger).toHaveBeenCalledWith({
      level: LogLevel.INFO,
      traceContextExtractor: extractActiveTraceContext,
    });
    expect(createOtlpLogSink).not.toHaveBeenCalled();
    expect(getLogger).not.toHaveBeenCalled();
  });

  it("logs が有効なら OTLP sink を logger へ注入する", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const bootstrapConfig = vi.fn();
    const initializeLogger = vi.fn();
    const getLogger = vi.fn();
    const createOtlpLogSink = vi.fn(() => vi.fn());
    const extractActiveTraceContext = vi.fn();
    vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig }));
    vi.doMock("./config/api/api.server", () => ({
      getApiConfig: () => ({ baseUrl: "https://api.example.test", mode: "live" }),
    }));
    vi.doMock("./config/observability/observability.server", () => ({
      getObservabilityConfig: () => ({
        serviceName: "Boilerplate Web",
        otlpEndpoint: "http://localhost:4318",
        tracesEnabled: false,
        metricsEnabled: false,
        logsEnabled: true,
      }),
    }));
    vi.doMock("./observability/initialize.server", () => ({ initializeObservability: vi.fn() }));
    vi.doMock("./logging/logging.server", () => ({ getLogger, initializeLogger }));
    vi.doMock("./observability/otlp-log-sink.server", () => ({ createOtlpLogSink }));
    vi.doMock("./observability/trace-context.server", () => ({ extractActiveTraceContext }));
    const { register } = await import("./instrumentation");

    await register();

    expect(createOtlpLogSink).toHaveBeenCalledWith("Boilerplate Web");
    expect(initializeLogger).toHaveBeenCalledWith({
      level: LogLevel.INFO,
      traceContextExtractor: extractActiveTraceContext,
      logRecordSink: expect.any(Function),
    });
  });

  it("trace と logs が有効なら相関付きの起動ログを出力する", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const info = vi.fn();
    const end = vi.fn();
    const getLogger = vi.fn(() => ({ info }));
    const startActiveSpan = vi.fn((_: string, callback: (span: { end: () => void }) => void) =>
      callback({ end }),
    );
    vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig: vi.fn() }));
    vi.doMock("./config/api/api.server", () => ({
      getApiConfig: () => ({ baseUrl: "https://api.example.test", mode: "live" }),
    }));
    vi.doMock("./config/observability/observability.server", () => ({
      getObservabilityConfig: () => ({
        serviceName: "Boilerplate Web",
        otlpEndpoint: "http://localhost:4318",
        tracesEnabled: true,
        metricsEnabled: false,
        logsEnabled: true,
      }),
    }));
    vi.doMock("./observability/initialize.server", () => ({ initializeObservability: vi.fn() }));
    vi.doMock("./logging/logging.server", () => ({ getLogger, initializeLogger: vi.fn() }));
    vi.doMock("./observability/otlp-log-sink.server", () => ({ createOtlpLogSink: vi.fn() }));
    vi.doMock("./observability/trace-context.server", () => ({
      extractActiveTraceContext: vi.fn(),
    }));
    vi.doMock("@opentelemetry/api", () => ({ trace: { getTracer: () => ({ startActiveSpan }) } }));
    const { register } = await import("./instrumentation");

    await register();

    expect(startActiveSpan).toHaveBeenCalledWith("observability.initialize", expect.any(Function));
    expect(info).toHaveBeenCalledWith("observability を初期化しました", {
      traces_enabled: true,
      metrics_enabled: false,
      logs_enabled: true,
    });
    expect(end).toHaveBeenCalledOnce();
  });

  it("trace が有効でも logs が無効なら起動ログを出力しない", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const startActiveSpan = vi.fn();
    const info = vi.fn();
    vi.doMock("./config/bootstrap.server", () => ({ bootstrapConfig: vi.fn() }));
    vi.doMock("./config/api/api.server", () => ({
      getApiConfig: () => ({ baseUrl: "https://api.example.test", mode: "live" }),
    }));
    vi.doMock("./config/observability/observability.server", () => ({
      getObservabilityConfig: () => ({
        serviceName: "Boilerplate Web",
        otlpEndpoint: "http://localhost:4318",
        tracesEnabled: true,
        metricsEnabled: false,
        logsEnabled: false,
      }),
    }));
    vi.doMock("./observability/initialize.server", () => ({ initializeObservability: vi.fn() }));
    vi.doMock("./logging/logging.server", () => ({
      getLogger: () => ({ info }),
      initializeLogger: vi.fn(),
    }));
    vi.doMock("./observability/otlp-log-sink.server", () => ({ createOtlpLogSink: vi.fn() }));
    vi.doMock("./observability/trace-context.server", () => ({
      extractActiveTraceContext: vi.fn(),
    }));
    vi.doMock("@opentelemetry/api", () => ({ trace: { getTracer: () => ({ startActiveSpan }) } }));
    const { register } = await import("./instrumentation");

    await register();

    expect(startActiveSpan).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("mock モードでは API の interception を立てる", async () => {
    const { register, listen } = await loadRegister({ mode: "mock" });

    await register();

    expect(listen).toHaveBeenCalledExactlyOnceWith({ onUnhandledRequest: "bypass" });
  });

  it("live モードでは API の interception を立てない", async () => {
    const { register, getApiConfig, listen } = await loadRegister({ mode: "live" });
    const { mockServer } = await import("../mocks/node");

    await register();

    expect(mockServer.listen).toBe(listen);
    expect(getApiConfig).toHaveBeenCalledOnce();
    expect(listen).not.toHaveBeenCalled();
  });

  it("設定の検証が終わるまで、API の接続モードを読まない", async () => {
    const validated = Promise.withResolvers<void>();
    const { register, bootstrapConfig, getApiConfig } = await loadRegister({});
    const reached = Promise.withResolvers<void>();
    bootstrapConfig.mockImplementation(() => {
      reached.resolve();
      return validated.promise;
    });
    await import("./config/api/api.server");

    const started = register();
    try {
      await Promise.race([reached.promise, started]);
      await vi.dynamicImportSettled();
      expect(getApiConfig).not.toHaveBeenCalled();
    } finally {
      validated.resolve();
      await started;
    }

    expect(getApiConfig).toHaveBeenCalledOnce();
  });

  it.each(RENDER_SPAN_RANGES)(
    "trace が有効で描画 span の範囲が $range なら、その範囲を渡す",
    async ({ screens, parts }) => {
      const { register, configureRenderSpans, runRenderSpan } = await loadRegister({
        tracesEnabled: true,
        renderScreenSpansEnabled: screens,
        renderPartSpansEnabled: parts,
      });

      await register();

      expect(configureRenderSpans).toHaveBeenCalledExactlyOnceWith({
        screens,
        parts,
        run: runRenderSpan,
      });
    },
  );

  it.each(RENDER_SPAN_RANGES)(
    "trace が無効なら、描画 span の範囲が $range でもすべて無効にする",
    async ({ screens, parts }) => {
      const { register, configureRenderSpans, runRenderSpan } = await loadRegister({
        tracesEnabled: false,
        renderScreenSpansEnabled: screens,
        renderPartSpansEnabled: parts,
      });

      await register();

      expect(configureRenderSpans).toHaveBeenCalledExactlyOnceWith({
        screens: false,
        parts: false,
        run: runRenderSpan,
      });
    },
  );
});
