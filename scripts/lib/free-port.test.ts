import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { assertPortFree } from "./free-port";

const { connect, createServer } = vi.hoisted(() => ({ connect: vi.fn(), createServer: vi.fn() }));

vi.mock("node:net", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:net")>()),
  connect,
  createServer,
}));

type Reply = "connect" | "error" | "timeout";

const destroy = vi.fn();
const listen = vi.fn();
const closed = vi.fn();

function replying(replies: Readonly<Record<string, Reply>>): void {
  connect.mockImplementation(({ host }: { host: string }) => {
    const socket = new EventEmitter();
    const reply = replies[host] ?? "error";

    if (reply !== "timeout") queueMicrotask(() => socket.emit(reply));

    return Object.assign(socket, {
      destroy: () => destroy(host),
      setTimeout: (_limit: number, onTimeout: () => void) => {
        if (reply === "timeout") queueMicrotask(onTimeout);
      },
    });
  });
}

function listening(outcome: "error" | "listening"): void {
  createServer.mockImplementation(() => {
    const server = new EventEmitter();

    return Object.assign(server, {
      listen: (port: number, host: string) => {
        listen(port, host);
        queueMicrotask(() => server.emit(outcome, new Error("EADDRINUSE")));
      },
      close: (onClosed: () => void) => {
        queueMicrotask(() => {
          closed();
          onClosed();
        });
      },
    });
  });
}

describe("assertPortFree", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    replying({});
    listening("listening");
  });

  // ----- 正常系 -----
  it("空いていれば通し、確かめるために開いた接続と口を閉じる", async () => {
    await assertPortFree(6206, "KNOB");

    expect(connect.mock.calls).toEqual([
      [{ host: "127.0.0.1", port: 6206 }],
      [{ host: "::1", port: 6206 }],
    ]);
    expect(destroy.mock.calls).toEqual([["127.0.0.1"], ["::1"]]);
    expect(listen.mock.calls).toEqual([[6206, "127.0.0.1"]]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("待ち受ける宛先を渡したら、その宛先でも繋ぎ、その宛先で待ち受けてみる", async () => {
    await assertPortFree(6206, "KNOB", "192.0.2.1");

    expect(connect).toHaveBeenLastCalledWith({ host: "192.0.2.1", port: 6206 });
    expect(listen.mock.calls).toEqual([[6206, "192.0.2.1"]]);
  });

  it("応答が返らない宛先は、接続を閉じて空きとみなす", async () => {
    replying({ "127.0.0.1": "timeout" });

    await assertPortFree(6206, "KNOB");

    expect(destroy.mock.calls).toEqual([["127.0.0.1"], ["::1"]]);
  });

  // ----- 異常系 -----
  it.each(["127.0.0.1", "::1", "192.0.2.1"])(
    "%s で応答があれば、接続を閉じ、宛先と変数の名前を出して止める",
    async (host) => {
      replying({ [host]: "connect" });

      await expect(assertPortFree(6206, "KNOB", "192.0.2.1")).rejects.toThrow(
        `ポート 6206 で ${host} が応答します。空いている番号を KNOB で渡してください。`,
      );
      expect(destroy).toHaveBeenLastCalledWith(host);
      expect(listen).not.toHaveBeenCalled();
    },
  );

  it("応答が無くても、待ち受けられなければ止める", async () => {
    listening("error");

    await expect(assertPortFree(6206, "KNOB", "192.0.2.1")).rejects.toThrow(
      "192.0.2.1 のポート 6206 で待ち受けられません。空いている番号を KNOB で渡してください。",
    );
  });
});
