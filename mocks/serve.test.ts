import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { passThroughOrigin } from "../vitest.setup.msw";

import { mockServer } from "./node";
import { startMockApi } from "./serve";

let server: ReturnType<typeof startMockApi> | undefined;

// 外側の要求を素通しにしないと、中継を通らずに MSW の応答が返る。
async function serve(): Promise<string> {
  server = startMockApi(0, "127.0.0.1");

  await new Promise<void>((resolve) => {
    server?.once("listening", () => resolve());
  });

  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  passThroughOrigin(origin);

  return origin;
}

afterEach(() => {
  server?.close();
  server = undefined;
});

describe("startMockApi", () => {
  // ----- 正常系 -----
  it("interception が返した応答をそのまま HTTP へ出す", async () => {
    mockServer.use(
      http.get("http://localhost:*/probe", () => HttpResponse.json({ answered: true })),
    );

    const response = await fetch(`${await serve()}/probe`);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ answered: true });
  });

  it("渡された宛先だけで待ち受ける", async () => {
    await serve();

    expect(server?.address()).toMatchObject({ address: "127.0.0.1" });
  });

  it("クエリを落とさずに渡す", async () => {
    mockServer.use(
      http.get("http://localhost:*/probe", ({ request }) =>
        HttpResponse.json({ q: new URL(request.url).searchParams.get("q") }),
      ),
    );

    const response = await fetch(`${await serve()}/probe?q=%E6%9D%B1%E4%BA%AC`);

    await expect(response.json()).resolves.toEqual({ q: "東京" });
  });

  // ----- 異常系 -----
  it("ハンドラが落ちた応答も、状態をそのまま流す", async () => {
    mockServer.use(
      http.get("http://localhost:*/probe", () => {
        throw new Error("応答を作れない");
      }),
    );

    const response = await fetch(`${await serve()}/probe`);

    expect(response.status).toBe(500);
  });

  it("URL として組めない要求行は 502 で返す", async () => {
    const port = Number(new URL(await serve()).port);

    // HTTP プロキシ向けの要求行では、パスの位置に絶対 URL が入る。
    const status = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write(
          "GET http://elsewhere.invalid/probe HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
        );
      });

      socket.once("data", (chunk) => resolve(chunk.toString()));
      socket.once("error", reject);
    });

    expect(status).toContain("502");
  });
});
