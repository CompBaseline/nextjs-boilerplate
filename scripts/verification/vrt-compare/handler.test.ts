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

import type { Comparison } from "../../../baseline/lib/comparison";
import type { ReviewComment } from "../../../baseline/lib/review-comment";
import { createCompareClient } from "../../../baseline/viewer/src/client/compare-client";
import viewerConfig from "../../../baseline/viewer/vite.config.mjs";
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

function pageWith(nonce: string) {
  return '<meta nonce="N"><link nonce="N">'.replaceAll("N", nonce);
}

function sessionStub() {
  return { open: vi.fn(), image: vi.fn(), opened: vi.fn(), release: vi.fn() };
}

function opens(session: ReturnType<typeof sessionStub>) {
  const comparison = { key: "7:a:b" };
  session.open.mockResolvedValue({ comparison, opening: 3 });
  session.opened.mockReturnValue(comparison);
}

function handlerOptions(overrides: Partial<HandlerOptions> = {}) {
  const session = sessionStub();
  const writer = {
    hasStatus: vi.fn(async (_pullRequest: number) => false),
    post: vi.fn<ReviewWriter["post"]>(async () => POSTED),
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

const POSTED = {
  commented: true,
  posted: true,
  comments: 1,
  labelled: false,
  verdict: null,
  labelKept: false,
  failure: null,
};

const everything = [{ path: "story/a.png", before: null, after: SHA }];

function review(change: object = {}) {
  return post("review", { key: "7:a:b", comments: [comment], accepted: [], ...change });
}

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

async function serve(session: Session, writer?: ReviewWriter): Promise<string> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { options } = handlerOptions({
    session,
    policy: { origins: [origin], token: "token" },
    ...(writer && { writer }),
  });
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
    const page = pageWith(STYLE_NONCE_PLACEHOLDER);
    const { options } = handlerOptions({ readAsset: async () => Buffer.from(page) });
    const nonces: string[] = [];

    for (let count = 0; count < 2; count += 1) {
      const { body, headers } = await send(options, {});
      const { "style-src": styles, ...others } = directives(headers);
      const nonce = /^'self' 'nonce-([\w-]{22})'$/.exec(styles ?? "")?.[1];
      expect(Object.values(others).join(" ")).not.toContain("nonce");
      expect(String(body)).toBe(pageWith(String(nonce)));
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

  it("ビルドした画面には、起動したフォルダーの最後の名前だけを渡す", () => {
    expect(viewerConfig).toMatchObject({
      define: { __VRT_COMPARE_FOLDER__: JSON.stringify(path.basename(process.cwd())) },
    });
  });

  it("URL を持たない要求には、画面の入口を返す", async () => {
    const { options, readAsset } = handlerOptions();

    expect((await send(options, { url: undefined })).status).toBe(200);
    expect(readAsset).toHaveBeenCalledWith(path.join(ASSETS, "index.html"));
  });

  it("番号の PR を開いて、比べた結果を返す", async () => {
    const { options, session } = handlerOptions();
    opens(session);

    expect(await send(options, open('{"pullRequest":7}'))).toMatchObject({
      status: 200,
      body: '{"comparison":{"key":"7:a:b"},"opening":3,"repository":"owner/name","readOnlyReason":null,"statusPosted":false}',
    });
    expect(session.open).toHaveBeenCalledWith(7);
  });

  it("前に状況を送っていれば、何も無い投稿も試せるように伝える", async () => {
    const { options, session, writer } = handlerOptions();
    opens(session);
    writer.hasStatus.mockResolvedValueOnce(true);

    const { body } = await send(options, open('{"pullRequest":7}'));

    expect(JSON.parse(String(body)).statusPosted).toBe(true);
    expect(writer.hasStatus.mock.calls).toEqual([[7]]);
  });

  it("見るだけの起動では、前に状況を送ったかを調べない", async () => {
    const { options, session, writer } = handlerOptions({ readOnlyReason: "見るだけ" });
    opens(session);

    const { body } = await send(options, open('{"pullRequest":7}'));

    expect(JSON.parse(String(body)).statusPosted).toBe(false);
    expect(writer.hasStatus).not.toHaveBeenCalled();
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
    opens(session);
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
      opening: 1,
      repository: "owner/name",
      readOnlyReason: null,
      statusPosted: false,
    });
    expect(await (await client.image("7:a:b", "old")).text()).toBe("old");
    expect(await (await client.image("7:a:b", "new")).text()).toBe("new");
    await expect(client.image("7:a:b", "other")).rejects.toThrow(
      "この PR で動いた画像ではありません。",
    );
  });

  it("画面の側の呼び出しで、実際の HTTP を通して、コメントと承認を 1 度に投稿でき、何も無い投稿も届く", async () => {
    const writer = {
      hasStatus: async () => false,
      post: vi.fn<ReviewWriter["post"]>(async () => POSTED),
    };
    const session = createSession({
      comparison: async () => shown,
      image: async (sha) => Buffer.from(sha),
    });
    const origin = await serve(session, writer);
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      realFetch(new URL(url, origin), { ...init, headers: { ...init.headers, origin } }),
    );
    const client = createCompareClient("token");
    await client.open(7);

    const submission = { comments: [comment], accepted: everything };
    expect(await client.post("7:a:b", submission)).toEqual(POSTED);
    const withdrawn = { ...POSTED, comments: 0, labelKept: null };
    writer.post.mockResolvedValueOnce(withdrawn);
    const nothing = { comments: [], accepted: [] };
    expect(await client.post("7:a:b", nothing)).toEqual(withdrawn);

    expect(writer.post.mock.calls).toEqual([
      [shown, { key: "7:a:b", ...submission }],
      [shown, { key: "7:a:b", ...nothing }],
    ]);
  });

  it.each([
    { name: "コメントだけ", change: {}, comments: [comment], accepted: [] },
    {
      name: "承認だけ",
      change: { comments: [], accepted: everything },
      comments: [],
      accepted: everything,
    },
  ])("$name を、開いている比較へ投稿し、結果を返す", async ({ change, comments, accepted }) => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);

    expect(await send(options, review(change))).toMatchObject({
      status: 200,
      body: JSON.stringify(POSTED),
    });
    expect(session.opened).toHaveBeenCalledWith("7:a:b");
    expect(writer.post.mock.calls).toEqual([[shown, { key: "7:a:b", comments, accepted }]]);
  });

  it("片付けを頼まれたら、頼んだ回の比較を手放す", async () => {
    const { options, session } = handlerOptions({ readOnlyReason: "見るだけ" });

    expect((await send(options, post("release", { opening: 3 }))).status).toBe(200);
    expect(session.release.mock.calls).toEqual([[3]]);
  });

  it("上限を超えた本文でも、接続を切らずに、短くするよう伝える", async () => {
    const origin = await serve(sessionStub());
    const response = await realFetch(new URL("/api/review", origin), {
      method: "POST",
      headers: { origin, [TOKEN_HEADER]: "token" },
      body: "x".repeat(8 * 1_024 * 1_024),
    });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain("短くしてください");
  });

  // ----- 異常系 -----
  it("見るだけの起動では、投稿を断り、その理由を伝える", async () => {
    const { options, session, writer } = handlerOptions({ readOnlyReason: "見るだけ" });
    session.opened.mockReturnValue(shown);

    expect(await send(options, review())).toMatchObject({ status: 403, message: "見るだけ" });
    expect(writer.post).not.toHaveBeenCalled();
  });

  it("別の PR に切り替わっていたら、投稿を断る", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(null);

    expect(await send(options, review())).toMatchObject({
      status: 409,
      message: "別の PR に切り替わりました。読み込み直してください。",
    });
    expect(writer.post).not.toHaveBeenCalled();
  });

  it("比較に出てこない画像へのコメントが 1 件でもあれば、どれも投稿しない", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);
    const comments = [comment, { ...comment, path: "story/other.png" }];

    expect((await send(options, review({ comments }))).status).toBe(400);
    expect(writer.post).not.toHaveBeenCalled();
  });

  it("承認した画像が比較と合わなければ、コメントも投稿しない", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);

    expect(
      await send(
        options,
        review({ accepted: [{ path: "story/a.png", before: null, after: "b".repeat(40) }] }),
      ),
    ).toMatchObject({
      status: 400,
      message: "承認した画像が、いまの比較と合いません。読み込み直してください。",
    });
    expect(writer.post).not.toHaveBeenCalled();
  });

  it.each(["review", "release"])("読めない本文の %s を断る", async (name) => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);

    expect((await send(options, post(name, {}))).status).toBe(400);
    expect(writer.post).not.toHaveBeenCalled();
    expect(session.release).not.toHaveBeenCalled();
  });

  it("投稿は 4 MiB まで読み、それを超えたら断る", async () => {
    const { options, session } = handlerOptions();
    session.opened.mockReturnValue(shown);
    const sized = (length: number) => {
      const [empty = ""] = review({ comments: [{ ...comment, text: "" }] }).body;

      return review({ comments: [{ ...comment, text: "x".repeat(length - empty.length) }] });
    };

    expect((await send(options, sized(4 * 1_024 * 1_024))).status).toBe(200);
    expect((await send(options, sized(4 * 1_024 * 1_024 + 1))).status).toBe(400);
  });

  it("前の投稿が終わっていなければ、その理由を伝える", async () => {
    const { options, session, writer } = handlerOptions();
    session.opened.mockReturnValue(shown);
    writer.post.mockRejectedValueOnce(new Error("前の投稿がまだ終わっていません。"));

    expect(await send(options, review())).toMatchObject({
      status: 502,
      message: "前の投稿がまだ終わっていません。",
    });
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

  it("前に状況を送ったかを読めなければ、何も無い投稿も試せるように伝える", async () => {
    const { options, session, writer } = handlerOptions();
    opens(session);
    writer.hasStatus.mockRejectedValueOnce(new Error("切断"));

    const { status, body } = await send(options, open('{"pullRequest":7}'));

    expect(status).toBe(200);
    expect(JSON.parse(String(body)).statusPosted).toBe(true);
  });

  it.each([
    { name: "別の PR が開かれた", turns: [8] },
    { name: "別の PR を挟んで、同じ PR が開き直された", turns: [8, 7] },
  ])("前に状況を送ったかを調べる間に$nameら、使えなくなった比較を返さない", async ({ turns }) => {
    const session = createSession({
      comparison: async (pullRequest) => ({ ...shown, pullRequest, key: `${pullRequest}:a:b` }),
      image: async (sha) => Buffer.from(sha),
    });
    const { options, writer } = handlerOptions({ session });
    const asked = Promise.withResolvers<boolean>();
    writer.hasStatus.mockReturnValueOnce(asked.promise);

    const first = send(options, open('{"pullRequest":7}'));
    await vi.waitFor(() => expect(session.opened("7:a:b")).not.toBeNull());
    for (const pullRequest of turns) {
      expect((await send(options, open(JSON.stringify({ pullRequest })))).status).toBe(200);
    }
    asked.resolve(false);

    expect(await first).toMatchObject({
      status: 409,
      message: "別の PR に切り替わったか、もう 1 度読み込まれました。",
    });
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
