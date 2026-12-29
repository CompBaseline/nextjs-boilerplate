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
  type Outcome = "listening" | "EADDRINUSE" | "EADDRNOTAVAIL" | "EAFNOSUPPORT";

  /** 宛先ごとに決めた結果を、次の番で知らせる取得先。 */
  function starting(outcomes: Readonly<Record<string, Outcome>>): Record<string, EventEmitter> {
    const servers: Record<string, EventEmitter> = {};

    startMockApi.mockImplementation((_port: number, host: string) => {
      const server = new EventEmitter();
      const outcome = outcomes[host];

      servers[host] = server;
      if (outcome === "listening") queueMicrotask(() => server.emit("listening"));
      else if (outcome !== undefined) {
        const error = Object.assign(new Error(outcome), { code: outcome });

        queueMicrotask(() => server.emit("error", error));
      }

      return server;
    });

    return servers;
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  // ----- 正常系 -----
  it("空きを確かめ、interception を始めてから、この機械の中の両方の宛先で待ち受ける", async () => {
    const servers = starting({ "127.0.0.1": "listening", "::1": "listening" });

    const opened = await openMockApi("http://localhost:18080");

    expect(opened).toEqual([servers["127.0.0.1"], servers["::1"]]);
    expect(assertPortFree).toHaveBeenCalledExactlyOnceWith(18080, "APP_API_BASE_URL の URL");
    expect(listen).toHaveBeenCalledExactlyOnceWith({ onUnhandledRequest: "error" });
    expect(startMockApi.mock.calls).toEqual([
      [18080, "127.0.0.1"],
      [18080, "::1"],
    ]);
    expect(assertPortFree).toHaveBeenCalledBefore(listen);
    expect(listen).toHaveBeenCalledBefore(startMockApi);
  });

  it("両方が待ち受けを始めるまで、立ったと答えない", async () => {
    const servers = starting({ "127.0.0.1": "listening" });
    const opened = vi.fn();
    const opening = openMockApi("http://localhost:18080").then(opened);

    await vi.waitFor(() => expect(servers["::1"]?.listenerCount("listening")).toBe(1));
    await new Promise((resolve) => setImmediate(resolve));
    expect(opened).not.toHaveBeenCalled();

    servers["::1"]?.emit("listening");
    await opening;
    expect(opened).toHaveBeenCalledOnce();
  });

  it.each(["EADDRNOTAVAIL", "EAFNOSUPPORT"] as const)(
    "IPv6 の無い機械では、IPv4 だけで待ち受ける（%s）",
    async (code) => {
      const servers = starting({ "127.0.0.1": "listening", "::1": code });

      const opened = await openMockApi("http://localhost:18080");

      expect(opened).toEqual([servers["127.0.0.1"]]);
    },
  );

  // ----- 異常系 -----
  it("ポートが塞がっていれば、立てずに投げる", async () => {
    assertPortFree.mockRejectedValue(new Error("塞がっています"));

    await expect(openMockApi("http://localhost:18080")).rejects.toThrow("塞がっています");

    expect(listen).not.toHaveBeenCalled();
    expect(startMockApi).not.toHaveBeenCalled();
  });

  it.each(["127.0.0.1", "::1"])(
    "空きを確かめた後に %s で待ち受けられなければ、空いている番号の渡し方を示して投げる",
    async (host) => {
      starting({ "127.0.0.1": "listening", "::1": "listening", [host]: "EADDRINUSE" });

      await expect(openMockApi("http://localhost:18080")).rejects.toThrow(
        `ポート 18080 は ${host} で待ち受けられません。空いている番号を APP_API_BASE_URL の URL で渡してください。`,
      );
    },
  );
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
