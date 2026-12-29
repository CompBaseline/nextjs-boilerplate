import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { exitCodeOf, openMockApi, portOf, servesMockApi } from "./build";

const { assertPortFree, listen, startMockApi } = vi.hoisted(() => ({
  assertPortFree: vi.fn(),
  listen: vi.fn(),
  startMockApi: vi.fn(),
}));

vi.mock("../lib/free-port", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/free-port")>()),
  assertPortFree,
}));
vi.mock("../../mocks/node", () => ({ mockServer: { listen } }));
vi.mock("../../mocks/serve", () => ({ startMockApi }));

describe("portOf", () => {
  // ----- 正常系 -----
  it("URL が名乗ったポートを読む", () => {
    expect(portOf("http://localhost:8080")).toBe(8080);
  });

  it("http の既定のポートを補う", () => {
    expect(portOf("http://example.test/v1")).toBe(80);
  });

  it("https の既定のポートを補う", () => {
    expect(portOf("https://example.test")).toBe(443);
  });

  // ----- 異常系 -----
  it("URL として読めなければ投げる", () => {
    expect(() => portOf("8080")).toThrow();
  });
});

describe("servesMockApi", () => {
  // ----- 正常系 -----
  it("mock を名乗る build は取得先を自分で立てる", () => {
    expect(servesMockApi("mock")).toBe(true);
  });

  it("live を名乗る build は立てない", () => {
    expect(servesMockApi("live")).toBe(false);
  });

  it("名乗りが無い build は立てない", () => {
    expect(servesMockApi(undefined)).toBe(false);
  });
});

describe("openMockApi", () => {
  const server = new EventEmitter();

  beforeEach(() => {
    vi.resetAllMocks();
    server.removeAllListeners();
    startMockApi.mockReturnValue(server);
  });

  // ----- 正常系 -----
  it("空きを確かめ、interception を始めてから、この機械の中だけで待ち受ける", async () => {
    startMockApi.mockImplementation(() => {
      queueMicrotask(() => server.emit("listening"));

      return server;
    });

    await expect(openMockApi("http://localhost:18080")).resolves.toBe(server);

    expect(assertPortFree).toHaveBeenCalledExactlyOnceWith(18080, "APP_API_BASE_URL の URL");
    expect(listen).toHaveBeenCalledExactlyOnceWith({ onUnhandledRequest: "error" });
    expect(startMockApi).toHaveBeenCalledExactlyOnceWith(18080, "127.0.0.1");
    expect(assertPortFree).toHaveBeenCalledBefore(listen);
    expect(listen).toHaveBeenCalledBefore(startMockApi);
  });

  it("待ち受けを始めるまで、立ったと答えない", async () => {
    const opened = vi.fn();
    const opening = openMockApi("http://localhost:18080").then(opened);

    await vi.waitFor(() => expect(server.listenerCount("listening")).toBe(1));
    expect(opened).not.toHaveBeenCalled();

    server.emit("listening");
    await opening;
    expect(opened).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it("ポートが塞がっていれば、立てずに投げる", async () => {
    assertPortFree.mockRejectedValue(new Error("塞がっています"));

    await expect(openMockApi("http://localhost:18080")).rejects.toThrow("塞がっています");

    expect(listen).not.toHaveBeenCalled();
    expect(startMockApi).not.toHaveBeenCalled();
  });

  it("確かめた後に塞がって待ち受けられなければ投げる", async () => {
    startMockApi.mockImplementation(() => {
      queueMicrotask(() => server.emit("error", new Error("EADDRINUSE")));

      return server;
    });

    await expect(openMockApi("http://localhost:18080")).rejects.toThrow("EADDRINUSE");
  });
});

describe("exitCodeOf", () => {
  // ----- 正常系 -----
  it("自分で終わった build の終了コードをそのまま返す", () => {
    expect(exitCodeOf(0, null)).toBe(0);
    expect(exitCodeOf(2, null)).toBe(2);
  });

  // ----- 異常系 -----
  it("SIGKILL で止まった build は 128 + 9 を返す", () => {
    expect(exitCodeOf(null, "SIGKILL")).toBe(137);
  });

  it("SIGTERM で止まった build は 128 + 15 を返す", () => {
    expect(exitCodeOf(null, "SIGTERM")).toBe(143);
  });

  it("終了コードもシグナルも無ければ 1 を返す", () => {
    expect(exitCodeOf(null, null)).toBe(1);
  });
});
