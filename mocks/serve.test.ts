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

/** `fetch` では作れない要求を、行のまま送る。閉じられるまでに届いた応答の全部を返す。 */
function sendRaw(origin: string, lines: readonly string[]): Promise<string> {
  const head = [...lines, "Host: localhost", "Connection: close", "", ""].join("\r\n");

  return new Promise((resolve, reject) => {
    const socket = connect(Number(new URL(origin).port), "127.0.0.1", () => {
      socket.write(head);
    });

    let answer = "";

    socket.on("data", (chunk) => {
      answer += chunk.toString();
    });
    socket.once("end", () => resolve(answer));
    socket.once("error", reject);
  });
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

  it("届いた口の番号で中継し、相手の Host は引き継がない", async () => {
    mockServer.use(
      http.get("http://localhost:*/probe", ({ request }) =>
        HttpResponse.json({ url: request.url, host: request.headers.get("host") }),
      ),
    );

    const origin = await serve();
    const response = await fetch(`${origin}/probe`);

    await expect(response.json()).resolves.toEqual({
      url: `http://localhost:${new URL(origin).port}/probe`,
      host: null,
    });
  });

  it("本文を持たない HEAD を、そのまま渡す", async () => {
    mockServer.use(
      http.head(
        "http://localhost:*/probe",
        () => new HttpResponse(null, { headers: { "x-answered": "1" } }),
      ),
    );

    const response = await fetch(`${await serve()}/probe`, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-answered")).toBe("1");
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

  it("要求の method、ヘッダー、本文を渡す", async () => {
    mockServer.use(
      http.post("http://localhost:*/probe", async ({ request }) =>
        HttpResponse.json({
          probe: request.headers.get("x-probe"),
          body: await request.text(),
        }),
      ),
    );

    const response = await fetch(`${await serve()}/probe`, {
      method: "POST",
      headers: { "x-probe": "3" },
      body: "東京",
    });

    await expect(response.json()).resolves.toEqual({ probe: "3", body: "東京" });
  });

  it("値を配列で受け取るヘッダーは渡さない", async () => {
    const received: (string | null)[] = [];

    mockServer.use(
      http.get("http://localhost:*/probe", ({ request }) => {
        received.push(request.headers.get("x-probe"), request.headers.get("set-cookie"));

        return HttpResponse.json({});
      }),
    );

    await sendRaw(await serve(), ["GET /probe HTTP/1.1", "X-Probe: 1", "Set-Cookie: a=1"]);

    expect(received).toEqual(["1", null]);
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
    // HTTP プロキシ向けの要求行では、パスの位置に絶対 URL が入る。
    const answer = await sendRaw(await serve(), ["GET http://elsewhere.invalid/probe HTTP/1.1"]);

    expect(answer).toMatch(/^HTTP\/1\.1 502 /);
  });
});
