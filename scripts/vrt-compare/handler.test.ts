import {
  createServer,
  IncomingMessage,
  type OutgoingHttpHeaders,
  request,
  type Server,
  ServerResponse,
} from "node:http";
import { type AddressInfo, Socket } from "node:net";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Comparison } from "../../baseline/lib/comparison";
import type { ReviewComment } from "../../baseline/lib/review-comment";
import { createCompareClient } from "../../baseline/viewer/src/client/compare-client";
import viewerConfig from "../../baseline/viewer/vite.config.mjs";
import { TOKEN_HEADER } from "./access";
import { createHandler, type HandlerOptions, STYLE_NONCE_PLACEHOLDER } from "./handler";
import type { ReviewWriter } from "./review";
import { createSession, type Session } from "./session";

const ORIGIN = "http://127.0.0.1:6206";
const ASSETS = path.resolve("/viewer");

type Call = {
  readonly method?: string;
  readonly url?: string | undefined;
  readonly headers?: IncomingMessage["headers"];
  readonly body?: readonly string[];
};

function sessionStub() {
  return { open: vi.fn(), image: vi.fn(), opened: vi.fn(), release: vi.fn() };
}

function handlerOptions(overrides: Partial<HandlerOptions> = {}) {
  const session = sessionStub();
  const writer = {
    comment: vi.fn<ReviewWriter["comment"]>(async () => undefined),
    approve: vi.fn<ReviewWriter["approve"]>(),
  };
  const readAsset = vi.fn(async (file: string) => Buffer.from(file));

  return {
    session,
    writer,
    readAsset,
    options: {
      writer,
      repository: "owner/name",
      readOnlyReason: null,
      policy: { origins: [ORIGIN], token: "合言葉" },
      session,
      assets: ASSETS,
      readAsset,
      ...overrides,
    },
  };
}

async function send(options: HandlerOptions, call: Call) {
  const incoming = new IncomingMessage(new Socket());
  const sent: { status?: number; headers?: OutgoingHttpHeaders; body?: unknown } = {};
  const response = Object.assign(new ServerResponse(incoming), {
    writeHead: (status: number, headers: OutgoingHttpHeaders) =>
      Object.assign(sent, { status, headers }),
    end: (body: unknown) => Object.assign(sent, { body }),
  });

  incoming.method = call.method ?? "GET";
  incoming.url = "url" in call ? call.url : "/";
  incoming.headers = {
    host: "127.0.0.1:6206",
    origin: ORIGIN,
    [TOKEN_HEADER]: "合言葉",
    ...call.headers,
  };
  const answered = createHandler(options)(incoming, response as unknown as ServerResponse);
  for (const chunk of call.body ?? []) {
    incoming.push(chunk);
    await setImmediate();
  }
  incoming.push(null);
  await answered;

  return {
    ...sent,
    message: typeof sent.body === "string" ? JSON.parse(sent.body).message : undefined,
  };
}

function open(...body: readonly string[]) {
  return { method: "POST", url: "/api/comparison", body };
}

function post(name: string, body: unknown) {
  return { method: "POST", url: `/api/${name}`, body: [JSON.stringify(body)] };
}

function directives(headers: OutgoingHttpHeaders | undefined): Record<string, string> {
  return Object.fromEntries(
    String(headers?.["content-security-policy"])
      .split("; ")
      .map((directive) => {
        const [name = "", ...values] = directive.split(" ");

        return [name, values.join(" ")];
      }),
  );
}

const SHA = "a".repeat(40);

const comment: ReviewComment = {
  path: "story/a.png",
  text: "x",
  before: null,
  after: { pointer: SHA, sha: SHA },
};

const shown: Comparison = {
  key: "7:a:b",
  pullRequest: 7,
  title: "t",
  merged: false,
  open: true,
  head: "c",
  before: "a",
  after: "b",
  movement: "moved",
  pointerPullRequest: null,
  images: [{ path: "story/a.png", kind: "added", before: null, after: SHA }],
};

function paddedBody(size: number): string {
  const [start, end] = ['{"pullRequest":7,"pad":"', '"}'];

  return start + "x".repeat(size - start.length - end.length) + end;
}

const realFetch = globalThis.fetch;
const servers: Server[] = [];

async function serve(session: Session): Promise<string> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { options } = handlerOptions({ session, policy: { origins: [origin], token: "token" } });
  server.on("request", createHandler(options));

  return origin;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("createHandler", () => {
  // ----- 正常系 -----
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

  it("画面の入口だけが、応答ごとに違う style の nonce を持つ", async () => {
    const page = `<meta nonce="${STYLE_NONCE_PLACEHOLDER}"><link nonce="${STYLE_NONCE_PLACEHOLDER}">`;
    const { options } = handlerOptions({ readAsset: async () => Buffer.from(page) });
    const nonces: string[] = [];

    for (let count = 0; count < 2; count += 1) {
      const { body, headers } = await send(options, {});
      const { "style-src": styles, ...others } = directives(headers);
      const nonce = /^'self' 'nonce-([\w-]{22})'$/.exec(styles ?? "")?.[1];
      expect(Object.values(others).join(" ")).not.toContain("nonce");
      expect(String(body)).toBe(`<meta nonce="${nonce}"><link nonce="${nonce}">`);
      nonces.push(String(nonce));
    }

    expect(new Set(nonces).size).toBe(2);
    const script = await send(options, { url: "/assets/index.js" });
    expect(String(script.body)).toBe(page);
    expect(directives(script.headers)["style-src"]).toBe("'self'");
    expect(String(script.headers?.["content-security-policy"])).not.toContain("nonce");
  });

  it("ビルドした画面が nonce の場所に置く文字は、応答で置き換える文字と同じ", () => {
    expect(viewerConfig).toMatchObject({ html: { cspNonce: STYLE_NONCE_PLACEHOLDER } });
  });

  it("URL を持たない要求には、画面の入口を返す", async () => {
    const { options, readAsset } = handlerOptions();

    expect((await send(options, { url: undefined })).status).toBe(200);
    expect(readAsset).toHaveBeenCalledWith(path.join(ASSETS, "index.html"));
  });

  it("番号の PR を開いて、比べた結果を返す", async () => {
    const { options, session } = handlerOptions();
    session.open.mockResolvedValueOnce({ key: "7:a:b" });

    expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
      status: 200,
      body: '{"comparison":{"key":"7:a:b"},"repository":"owner/name","readOnlyReason":null}',
    });
    expect(session.open).toHaveBeenCalledWith(7);
  });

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

  it("上限ちょうどの本文を読み、分かれて届いてもつなげて読む", async () => {
    const { options, session } = handlerOptions();
    session.open.mockResolvedValue({ key: "7:a:b" });
    const body = paddedBody(1_024);

    expect((await send(options, open(body))).status).toBe(200);
    expect((await send(options, open(body.slice(0, 600), body.slice(600)))).status).toBe(200);
    expect(session.open.mock.calls).toEqual([[7], [7]]);
  });

  it("画面の側の呼び出しで、実際の HTTP を通して比較と画像を受け取れる", async () => {
    const comparison: Comparison = {
      key: "7:a:b",
      pullRequest: 7,
      title: "題",
      merged: false,
      open: true,
      head: "c",
      before: "a",
      after: "b",
      movement: "moved",
      pointerPullRequest: null,
      images: [{ path: "story/a.png", kind: "changed", before: "old", after: "new" }],
    };
    const session = createSession({
      comparison: async () => comparison,
      image: async (sha) => Buffer.from(sha),
    });
    const origin = await serve(session);
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      realFetch(new URL(url, origin), { ...init, headers: { ...init.headers, origin } }),
    );
    const client = createCompareClient("token");

    expect(await client.open(7)).toEqual({
      comparison,
      repository: "owner/name",
      readOnlyReason: null,
    });
    expect(await (await client.image("7:a:b", "old")).text()).toBe("old");
    expect(await (await client.image("7:a:b", "new")).text()).toBe("new");
    await expect(client.image("7:a:b", "other")).rejects.toThrow(
      "この PR で動いた画像ではありません。",
    );
  });

  it("コメントを、開いている比較へ投稿する", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);

    expect(
      (await send(options, post("comments", { key: "7:a:b", comments: [comment] }))).status,
    ).toBe(200);
    expect(session.opened).toHaveBeenCalledWith("7:a:b");
    expect(writer.comment.mock.calls).toEqual([[shown, [comment]]]);
  });

  it("開いている比較を承認し、判定を返す", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);
    writer.approve.mockResolvedValue({ approved: true, message: "承認されています" });

    expect(await send(options, post("approval", { key: "7:a:b" }))).toMatchObject({
      status: 200,
      body: '{"approved":true,"message":"承認されています"}',
    });
    expect(writer.approve.mock.calls).toEqual([[shown]]);
  });

  it("片付けを頼まれたら、開いている比較を手放す", async () => {
    const { options, session } = handlerOptions({ readOnlyReason: "見るだけ" });

    expect((await send(options, post("release", {}))).status).toBe(200);
    expect(session.release).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it.each(["comments", "approval"])(
    "見るだけの起動では、%s を断り、その理由を伝える",
    async (name) => {
      const { options, session, writer } = handlerOptions({ readOnlyReason: "見るだけ" });
      session.opened.mockReturnValue(shown);

      expect(await send(options, post(name, { key: "7:a:b", comments: [comment] }))).toMatchObject({
        status: 403,
        message: "見るだけ",
      });
      expect(writer.comment).not.toHaveBeenCalled();
      expect(writer.approve).not.toHaveBeenCalled();
    },
  );

  it.each(["comments", "approval"])("別の PR に切り替わっていたら、%s を断る", async (name) => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(null);

    expect(await send(options, post(name, { key: "7:a:b", comments: [comment] }))).toMatchObject({
      status: 409,
      message: "別の PR に切り替わりました。読み込み直してください。",
    });
    expect(writer.comment).not.toHaveBeenCalled();
    expect(writer.approve).not.toHaveBeenCalled();
  });

  it("比較に出てこない画像へのコメントが 1 件でもあれば、どれも投稿しない", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);
    const comments = [comment, { ...comment, path: "story/other.png" }];

    expect((await send(options, post("comments", { key: "7:a:b", comments }))).status).toBe(400);
    expect(writer.comment).not.toHaveBeenCalled();
  });

  it.each(["comments", "approval"])("読めない本文の %s を断る", async (name) => {
    const { options, session } = handlerOptions();
    session.opened.mockReturnValue(shown);

    expect((await send(options, post(name, {}))).status).toBe(400);
  });

  it("コメントは 1 MiB まで読み、それを超えたら断る", async () => {
    const { options, session } = handlerOptions();
    session.opened.mockReturnValue(shown);
    const size = JSON.stringify({ key: "7:a:b", comments: [{ ...comment, text: "" }] }).length;
    const sized = (length: number) => ({
      key: "7:a:b",
      comments: [{ ...comment, text: "x".repeat(length - size) }],
    });

    expect((await send(options, post("comments", sized(1_024 * 1_024)))).status).toBe(200);
    expect((await send(options, post("comments", sized(1_024 * 1_024 + 1)))).status).toBe(400);
  });

  it("投稿に失敗したら、その理由を伝える", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);
    writer.comment.mockRejectedValueOnce(new Error("GitHub に書き込めませんでした。"));

    expect(
      await send(options, post("comments", { key: "7:a:b", comments: [comment] })),
    ).toMatchObject({ status: 502, message: "GitHub に書き込めませんでした。" });
  });

  it.each([
    { name: "配る場所の外を指す", url: "/..%2f..%2fsecret" },
    { name: "文字に戻せない", url: "/%" },
  ])("$name位置は、読まずに見つからないと答える", async ({ url }) => {
    const { options, readAsset } = handlerOptions();

    expect((await send(options, { url })).status).toBe(404);
    expect(readAsset).not.toHaveBeenCalled();
  });

  it("合言葉を 2 つ送る操作を断る", async () => {
    const session = sessionStub();
    const origin = await serve(session);
    const status = await new Promise((resolve, reject) => {
      const outgoing = request(
        new URL("/api/image", origin),
        { headers: { origin, [TOKEN_HEADER]: ["token", "token"] } },
        (response) => {
          response.resume();
          resolve(response.statusCode);
        },
      );
      outgoing.once("error", reject);
      outgoing.end();
    });

    expect(status).toBe(401);
    expect(session.image).not.toHaveBeenCalled();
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

  it.each([
    { name: "合言葉が無い", headers: { [TOKEN_HEADER]: undefined } },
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

  it.each([
    "",
    "7",
    "null",
    "{}",
    '{"pullRequest":"7"}',
    '{"pullRequest":0}',
    '{"pullRequest":1.5}',
    paddedBody(1_025),
  ])("番号を読めない本文 %# を断る", async (body) => {
    const { options, session } = handlerOptions();

    expect(await send(options, open(body))).toMatchObject({
      status: 400,
      message: "PR の番号を読めません。",
    });
    expect(session.open).not.toHaveBeenCalled();
  });

  it("途中でもう 1 度開かれたら、そう伝える", async () => {
    const { options, session } = handlerOptions();
    session.open.mockResolvedValueOnce("superseded");

    expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
      status: 409,
      message: "別の PR に切り替わったか、もう 1 度読み込まれました。",
    });
  });

  it("見つからなければ、番号と権限のほかに、整理された画像の可能性も添えて 404 にする", async () => {
    const { options, session } = handlerOptions();
    session.open.mockRejectedValueOnce(Object.assign(new Error("失敗"), { stderr: "(HTTP 404)" }));

    expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
      status: 404,
      message:
        "PR か画像が見つかりません。番号と、gh でログインした人の権限を確かめてください。古い PR では、比べる画像が整理されて残っていないこともあります。",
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

  it.each([
    { result: "switched", status: 409 },
    { result: "unlisted", status: 404 },
  ])("$result なら $status にする", async ({ result, status }) => {
    const { options, session } = handlerOptions();
    session.image.mockResolvedValueOnce(result);

    expect((await send(options, { url: "/api/image" })).status).toBe(status);
    expect(session.image).toHaveBeenCalledWith("", "");
  });

  it("分かれて届いた本文も、合計で上限を超えたら断る", async () => {
    const { options, session } = handlerOptions();
    const body = paddedBody(1_025);

    expect((await send(options, open(body.slice(0, 600), body.slice(600)))).status).toBe(400);
    expect(session.open).not.toHaveBeenCalled();
  });
});
