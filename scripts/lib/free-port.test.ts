import { EventEmitter } from "node:events";
import { type AddressInfo, createServer, type Server } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assertPortFree } from "./free-port";

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock("node:net", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:net")>()),
  connect,
}));

type Reply = "connect" | "error" | "timeout";

function replying(replies: Readonly<Record<string, Reply>>): void {
  connect.mockImplementation(({ host }: { host: string }) => {
    const socket = new EventEmitter();
    const reply = replies[host] ?? "error";

    if (reply !== "timeout") queueMicrotask(() => socket.emit(reply));

    return Object.assign(socket, {
      destroy: vi.fn(),
      setTimeout: (_limit: number, onTimeout: () => void) => {
        if (reply === "timeout") queueMicrotask(onTimeout);
      },
    });
  });
}

async function listenOnFreePort(): Promise<{ server: Server; port: number }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return { server, port: (server.address() as AddressInfo).port };
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe("assertPortFree", () => {
  let held: Server | undefined;

  beforeEach(() => {
    connect.mockReset();
    replying({});
  });

  afterEach(async () => {
    if (held !== undefined) await close(held);
    held = undefined;
  });

  it("空いていれば通し、確かめるために開いた口を閉じる", async () => {
    const { server, port } = await listenOnFreePort();
    await close(server);

    await assertPortFree(port, "KNOB");
    await assertPortFree(port, "KNOB");

    expect(connect.mock.calls.slice(0, 2).map(([target]) => target)).toEqual([
      { host: "127.0.0.1", port },
      { host: "::1", port },
    ]);
  });

  it.each(["127.0.0.1", "::1"])(
    "%s で応答があれば、宛先と変数の名前を出して止める",
    async (host) => {
      replying({ [host]: "connect" });

      await expect(assertPortFree(6206, "KNOB")).rejects.toThrow(
        `ポート 6206 で ${host} が応答します。空いている番号を KNOB で渡してください。`,
      );
    },
  );

  it("待ち受ける宛先を渡したら、その宛先の応答も見る", async () => {
    replying({ "192.0.2.1": "connect" });

    await expect(assertPortFree(6206, "KNOB", "192.0.2.1")).rejects.toThrow(
      "192.0.2.1 が応答します",
    );
  });

  it("応答が返らなくても、待ち受けられなければ止める", async () => {
    const { server, port } = await listenOnFreePort();
    held = server;
    replying({ "127.0.0.1": "timeout" });

    await expect(assertPortFree(port, "KNOB")).rejects.toThrow(
      `127.0.0.1 のポート ${port} で待ち受けられません。空いている番号を KNOB で渡してください。`,
    );
  });
});
