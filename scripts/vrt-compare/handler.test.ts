import { IncomingMessage, type OutgoingHttpHeaders, ServerResponse } from "node:http";
import { Socket } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { TOKEN_HEADER } from "./access";
import { createHandler, type HandlerOptions } from "./handler";

const ORIGIN = "http://127.0.0.1:6206";
const ASSETS = path.resolve("/viewer");

type Call = {
  readonly method?: string;
  readonly url?: string | undefined;
  readonly headers?: IncomingMessage["headers"];
  readonly body?: string;
};

function handlerOptions(overrides: Partial<HandlerOptions> = {}) {
  const session = { open: vi.fn(), image: vi.fn() };
  const readAsset = vi.fn(async (file: string) => Buffer.from(file));

  return {
    session,
    readAsset,
    options: {
      policy: { origins: [ORIGIN], token: "合言葉" },
      session,
      assets: ASSETS,
      readAsset,
      ...overrides,
    },
  };
}

async function send(options: HandlerOptions, call: Call) {
  const request = new IncomingMessage(new Socket());
  const sent: { status?: number; headers?: OutgoingHttpHeaders; body?: unknown } = {};
  const response = Object.assign(new ServerResponse(request), {
    writeHead: (status: number, headers: OutgoingHttpHeaders) =>
      Object.assign(sent, { status, headers }),
    end: (body: unknown) => Object.assign(sent, { body }),
  });

  request.method = call.method ?? "GET";
  request.url = "url" in call ? call.url : "/";
  request.headers = {
    host: "127.0.0.1:6206",
    origin: ORIGIN,
    [TOKEN_HEADER]: "合言葉",
    ...call.headers,
  };
  request.push(call.body ?? null);
  if (call.body !== undefined) request.push(null);

  await createHandler(options)(request, response as unknown as ServerResponse);

  return {
    ...sent,
    message: typeof sent.body === "string" ? JSON.parse(sent.body).message : undefined,
  };
}

function open(body: string) {
  return { method: "POST", url: "/api/comparison", body };
}

describe("createHandler", () => {
  describe("画面のファイル", () => {
    it("根を開いたら、画面の入口を返す", async () => {
      const { options } = handlerOptions();
      const sent = await send(options, { headers: { [TOKEN_HEADER]: undefined } });

      expect(sent).toMatchObject({
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: Buffer.from(path.join(ASSETS, "index.html")),
      });
    });

    it("どの応答も、溜めさせず、外から読み込ませず、枠にも入れさせない", async () => {
      const { options } = handlerOptions();
      const { headers } = await send(options, {});

      expect(headers).toMatchObject({
        "cache-control": "no-store",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      });
      expect(headers?.["content-security-policy"]).toContain("default-src 'none'");
      expect(headers?.["content-security-policy"]).toContain("frame-ancestors 'none'");
    });

    it.each(["/..%2f..%2fsecret", "/%"])("配る場所の外を指す %s を読まない", async (url) => {
      const { options, readAsset } = handlerOptions();

      expect((await send(options, { url })).status).toBe(404);
      expect(readAsset).not.toHaveBeenCalled();
    });

    it("無いファイルは 404 にする", async () => {
      const { options, readAsset } = handlerOptions();
      readAsset.mockRejectedValueOnce(new Error("ENOENT"));

      expect(await send(options, { url: "/none.js" })).toMatchObject({
        status: 404,
        message: "ページがありません。",
      });
    });

    it("読み取り以外の操作を断る", async () => {
      const { options, readAsset } = handlerOptions();

      expect((await send(options, { method: "POST" })).status).toBe(405);
      expect(readAsset).not.toHaveBeenCalled();
    });
  });

  describe("受ける要求", () => {
    it("宛先が違えば、画面のファイルも返さない", async () => {
      const { options, readAsset } = handlerOptions();

      expect((await send(options, { headers: { host: "rebind.example.test:6206" } })).status).toBe(
        403,
      );
      expect(readAsset).not.toHaveBeenCalled();
    });

    it("読めない URL を断る", async () => {
      const { options } = handlerOptions();

      expect(await send(options, { url: "//" })).toMatchObject({
        status: 400,
        message: "URL を読めません。",
      });
    });

    it("URL を持たない要求には、画面の入口を返す", async () => {
      const { options, readAsset } = handlerOptions();

      expect((await send(options, { url: undefined })).status).toBe(200);
      expect(readAsset).toHaveBeenCalledWith(path.join(ASSETS, "index.html"));
    });

    it.each([
      { name: "合言葉が無い", headers: { [TOKEN_HEADER]: undefined } },
      { name: "合言葉が 2 つある", headers: { [TOKEN_HEADER]: ["合言葉", "合言葉"] } },
      { name: "送り元が違う", headers: { origin: "https://other.example.test" } },
    ])("$name 操作を断り、GitHub へ取りに行かない", async ({ headers }) => {
      const { options, session } = handlerOptions();

      expect(await send(options, { ...open('{"pullRequest":7}'), headers })).toMatchObject({
        status: 401,
        message: "make vrt-compare が出した URL で開き直してください。",
      });
      expect(session.open).not.toHaveBeenCalled();
    });

    it.each([
      { method: "GET", url: "/api/comparison" },
      { method: "POST", url: "/api/image" },
      { method: "GET", url: "/api/unknown" },
    ])("$method $url は無い操作として断る", async (call) => {
      const { options } = handlerOptions();

      expect(await send(options, call)).toMatchObject({
        status: 404,
        message: "この操作はありません。",
      });
    });
  });

  describe("PR を開く", () => {
    it("番号の PR を開いて、比べた結果を返す", async () => {
      const { options, session } = handlerOptions();
      session.open.mockResolvedValueOnce({ key: "7:a:b" });

      expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
        status: 200,
        body: '{"key":"7:a:b"}',
      });
      expect(session.open).toHaveBeenCalledWith(7);
    });

    it.each([
      "",
      "7",
      "null",
      "{}",
      '{"pullRequest":"7"}',
      '{"pullRequest":0}',
      '{"pullRequest":1.5}',
      `{"pullRequest":7,"pad":"${"x".repeat(1_024)}"}`,
    ])("番号を読めない本文 %# を断る", async (body) => {
      const { options, session } = handlerOptions();

      expect(await send(options, open(body))).toMatchObject({
        status: 400,
        message: "PR の番号を読めません。",
      });
      expect(session.open).not.toHaveBeenCalled();
    });

    it("途中で別の PR に切り替わったら、そう伝える", async () => {
      const { options, session } = handlerOptions();
      session.open.mockResolvedValueOnce("superseded");

      expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
        status: 409,
        message: "別の PR に切り替わりました。",
      });
    });

    it("見つからない PR は、確かめることを添えて 404 にする", async () => {
      const { options, session } = handlerOptions();
      session.open.mockRejectedValueOnce(
        Object.assign(new Error("失敗"), { stderr: "(HTTP 404)" }),
      );

      expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
        status: 404,
        message: expect.stringContaining("PR か画像が見つかりません。"),
      });
    });

    it("GitHub から読めなければ、理由を添えて 502 にする", async () => {
      const { options, session } = handlerOptions();
      session.open.mockRejectedValueOnce(new Error("GitHub の応答を読めません。"));

      expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
        status: 502,
        message: "GitHub の応答を読めません。",
      });
    });
  });

  describe("画像", () => {
    it("鍵と SHA で画像を返す", async () => {
      const { options, session } = handlerOptions();
      session.image.mockResolvedValueOnce(Buffer.from([1]));

      expect(await send(options, { url: "/api/image?key=7%3Aa%3Ab&sha=x" })).toMatchObject({
        status: 200,
        headers: { "content-type": "image/png" },
        body: Buffer.from([1]),
      });
      expect(session.image).toHaveBeenCalledWith("7:a:b", "x");
    });

    it.each([
      { result: "switched", status: 409 },
      { result: "unlisted", status: 404 },
    ])("$result なら $status にする", async ({ result, status }) => {
      const { options, session } = handlerOptions();
      session.image.mockResolvedValueOnce(result);

      expect((await send(options, { url: "/api/image" })).status).toBe(status);
      expect(session.image).toHaveBeenCalledWith("", "");
    });
  });
});
