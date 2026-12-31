import type { Server } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CONTROL_PATH,
  COUPONS_PATH,
  OPERATION,
  type Plan,
  reportSchema,
  SHIPPABLE_PATH,
  serveSubmissionBackend,
  type Upstream,
} from "./backend";

const TOKEN = "Bearer test-access-token:one";
const USER_ID = "0195f0c2-0000-7000-8000-00000000000a";

const realFetch = globalThis.fetch;
const servers: Server[] = [];

async function start(upstream: Upstream) {
  const server = await serveSubmissionBackend("127.0.0.1", 0, upstream);
  servers.push(server);

  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("ポートを読めません");
  const origin = `http://127.0.0.1:${address.port}`;
  const control = (token: string) => `${origin}${CONTROL_PATH}${encodeURIComponent(token)}`;

  return {
    port: address.port,
    get: (path: string, headers: Record<string, string> = { authorization: TOKEN }) =>
      realFetch(`${origin}${path}`, { headers }),
    submit: (
      key: string | null,
      body: string,
      token = TOKEN,
      operation: string = OPERATION.order,
    ) =>
      realFetch(`${origin}${operation}`, {
        method: "POST",
        headers: { authorization: token, ...(key === null ? {} : { "idempotency-key": key }) },
        body,
      }),
    write: (path: string) =>
      realFetch(`${origin}${path}`, {
        method: "PUT",
        headers: { authorization: TOKEN },
        body: '{"quantity":2}',
      }),
    plan: (plan: Plan, token = TOKEN) =>
      realFetch(control(token), { method: "PUT", body: JSON.stringify(plan) }),
    report: async (token = TOKEN) =>
      reportSchema.parse(await (await realFetch(control(token))).json()),
  };
}

const answering = (value: unknown, status = 200) =>
  vi.fn<Upstream>(async () => Response.json(value, { status }));

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();

      return new Promise((resolve) => server.close(resolve));
    }),
  );
});

describe("serveSubmissionBackend", () => {
  // ----- 正常系 -----
  it("操作ではない要求は、中身を変えずに中継して数えない", async () => {
    const upstream = answering({ name: "a" }, 404);
    const backend = await start(upstream);

    const answered = await backend.get("/v1/products?page=2");

    expect(answered.status).toBe(404);
    await expect(answered.json()).resolves.toEqual({ name: "a" });
    expect(upstream.mock.calls[0]?.[0]).toBe("http://localhost/v1/products?page=2");
    await expect(backend.report()).resolves.toEqual({ sent: [], completed: [], written: [] });
  });

  it("接続の都合のヘッダーは中継せず、ほかは渡す", async () => {
    const upstream = answering({});
    const backend = await start(upstream);

    await backend.get("/v1/products");

    const headers = new Headers(upstream.mock.calls[0]?.[1].headers);
    expect(headers.get("authorization")).toBe(TOKEN);
    expect(headers.has("host")).toBe(false);
    expect(headers.has("connection")).toBe(false);
  });

  it("操作ではない書き込みは、中継して、method とパスを人ごとに残す", async () => {
    const upstream = answering({ id: "cart" }, 201);
    const backend = await start(upstream);

    const answered = await backend.write("/v1/carts/me/items/p?from=list");

    expect(answered.status).toBe(201);
    await expect(answered.json()).resolves.toEqual({ id: "cart" });
    expect(upstream).toHaveBeenCalledExactlyOnceWith(
      "http://localhost/v1/carts/me/items/p?from=list",
      expect.objectContaining({ method: "PUT", body: '{"quantity":2}' }),
    );
    expect((await backend.report()).written).toEqual(["PUT /v1/carts/me/items/p"]);
    expect((await backend.report("Bearer test-access-token:two")).written).toEqual([]);
  });

  it("違うキーの操作は、内容が同じでも別に成立する", async () => {
    const backend = await start(answering({ id: "p" }, 201));

    await backend.submit("k1", "{}");
    const second = await backend.submit("k2", "{}");

    expect(second.status).toBe(201);
    const { completed } = await backend.report();
    expect(completed.map(({ key }) => key)).toEqual(["k1", "k2"]);
  });

  it("同じキーと内容の再送は、送信だけを数え、成立は増やさない", async () => {
    const backend = await start(answering({ id: "p" }, 201));

    await backend.submit("k1", "{}");
    const again = await backend.submit("k1", "{}");

    expect(again.status).toBe(201);
    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(2);
    expect(completed).toEqual([{ operation: OPERATION.order, key: "k1", body: "{}" }]);
  });

  it("ログインしている人ごとに分けて数える", async () => {
    const backend = await start(answering({}));

    await backend.submit("k1", "{}");
    await backend.submit("k1", "{}", "Bearer test-access-token:two");
    await backend.submit("k2", "{}", "Bearer test-access-token:two");

    expect((await backend.report()).completed).toHaveLength(1);
    expect((await backend.report("Bearer test-access-token:two")).completed).toHaveLength(2);
  });

  it("発送待ちの一覧から先頭の便を除くのは、指示した間だけ", async () => {
    const backend = await start(answering({ groups: [{ userId: "a" }, { userId: "b" }] }));
    const read = async () => (await backend.get(SHIPPABLE_PATH)).json();

    await expect(read()).resolves.toEqual({ groups: [{ userId: "a" }, { userId: "b" }] });

    await backend.plan({ hidesFirstGroup: true });

    await expect(read()).resolves.toEqual({ groups: [{ userId: "b" }] });

    await backend.plan({ hidesFirstGroup: false });

    await expect(read()).resolves.toEqual({ groups: [{ userId: "a" }, { userId: "b" }] });
  });

  it("同じキーの 2 回目には、中継せずに初めの応答を返す", async () => {
    let count = 0;
    const upstream = vi.fn<Upstream>(async () => {
      count += 1;

      return Response.json({ count }, { status: 201 });
    });
    const backend = await start(upstream);

    await backend.submit("k1", "{}");
    const again = await backend.submit("k1", "{}");

    expect(again.status).toBe(201);
    await expect(again.json()).resolves.toEqual({ count: 1 });
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    OPERATION.inquiryMessage,
    OPERATION.defineCampaign,
    OPERATION.register,
    `/v1/inquiries/${USER_ID}/messages`,
  ])("%s への送信を、ほかの書き込みと分けて数える", async (operation) => {
    const backend = await start(answering({}, 201));

    await backend.submit("k1", '{"a":1}', TOKEN, operation);

    const submission = { operation, key: "k1", body: '{"a":1}' };
    await expect(backend.report()).resolves.toEqual({
      sent: [submission],
      completed: [submission],
      written: [],
    });
  });

  it("トークンが替わっても、最後に持つ人が同じなら同じ人として数える", async () => {
    const backend = await start(answering({}, 201));
    const registering = "Bearer test-registration:eligible:user:one";

    await backend.submit("k1", "{}", registering);
    await backend.submit("k1", "{}");

    const { sent, completed } = await backend.report(registering);
    expect(sent).toHaveLength(2);
    expect(completed).toHaveLength(1);
  });

  it("カートの先頭の行だけを、指示した値に変える", async () => {
    const items = [
      { id: "a", unitPrice: "100", quantity: 1 },
      { id: "b", unitPrice: "200", quantity: 1 },
    ];
    const backend = await start(answering({ id: "cart", items }));

    await expect((await backend.get("/v1/carts/me")).json()).resolves.toEqual({
      id: "cart",
      items,
    });
    await backend.plan({ firstLine: { productId: "p", quantity: 3 } });

    await expect((await backend.get("/v1/carts/me")).json()).resolves.toEqual({
      id: "cart",
      items: [{ id: "a", productId: "p", unitPrice: "100", quantity: 3 }, items[1]],
    });
  });

  it("購入履歴の続きを、重ならない注文で終わりなく返す", async () => {
    const backend = await start(answering({ items: [{ code: "a", total: 1 }], nextCursor: null }));
    const page = async (query: string) =>
      (await backend.get(`${OPERATION.order}?first=20${query}`)).json();

    await backend.plan({ endlessHistory: true });

    await expect(page("")).resolves.toMatchObject({
      items: expect.arrayContaining([
        { code: "history-0", total: 1 },
        { code: "history-19", total: 1 },
      ]),
      nextCursor: "20",
    });
    await expect(page("&after=20")).resolves.toMatchObject({
      items: expect.arrayContaining([{ code: "history-20", total: 1 }]),
      nextCursor: "40",
    });
  });

  it("キャンペーンの一覧の総件数だけを、指示した数に替える", async () => {
    const backend = await start(answering({ campaigns: [{ code: "a" }], total: 1 }));

    await backend.plan({ campaignTotal: 40 });

    await expect((await backend.get(`${OPERATION.defineCampaign}?page=2`)).json()).resolves.toEqual(
      { campaigns: [{ code: "a" }], total: 40 },
    );
  });

  it("利用者の応答の id を、要求した id に揃える", async () => {
    const backend = await start(answering({ id: "other", name: "a" }));

    await expect((await backend.get(`/v1/users/${USER_ID}`)).json()).resolves.toEqual({
      id: USER_ID,
      name: "a",
    });
  });

  it("答えない指示では、成立させてから、次の指示が届くまで待つ", async () => {
    const upstream = answering({});
    const backend = await start(upstream);
    await backend.plan({ held: true });

    const pending = backend.submit("k1", "{}");
    await vi.waitFor(async () => expect((await backend.report()).completed).toHaveLength(1));

    expect(upstream).not.toHaveBeenCalled();
    await backend.plan({});
    await pending;
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  // ----- 異常系 -----
  it("断る指示では、その状態を返し、送信だけを数える", async () => {
    const backend = await start(answering({}));
    await backend.plan({ refuse: 503 });

    expect((await backend.submit("k1", "{}")).status).toBe(503);

    const { sent, completed } = await backend.report();
    expect(sent).toHaveLength(1);
    expect(completed).toEqual([]);
  });

  it("同じキーで内容が違えば 422 を返し、成立を増やさない", async () => {
    const backend = await start(answering({}));

    await backend.submit("k1", '{"a":1}');

    const refused = await backend.submit("k1", '{"a":2}');

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect((await backend.report()).completed).toHaveLength(1);
  });

  it("同じキーでも操作が違えば 422 を返し、成立を増やさない", async () => {
    const backend = await start(answering({}));

    await backend.submit("k1", "{}");
    const other = await backend.submit("k1", "{}", TOKEN, OPERATION.claim);

    expect(other.status).toBe(422);
    expect((await backend.report()).completed).toHaveLength(1);
  });

  it("初めの応答ができる前に同じキーが届いたら 409 を返す", async () => {
    const backend = await start(answering({}, 201));
    await backend.plan({ held: true });

    const pending = backend.submit("k1", "{}");
    await vi.waitFor(async () => expect((await backend.report()).completed).toHaveLength(1));

    expect((await backend.submit("k1", "{}")).status).toBe(409);
    await backend.plan({});
    expect((await pending).status).toBe(201);
  });

  it("中継先が断った送信は成立に数えず、同じキーの次の送信を中継する", async () => {
    const upstream = answering({}, 201);
    upstream.mockImplementationOnce(async () => Response.json({}, { status: 403 }));
    const backend = await start(upstream);

    expect((await backend.submit("k1", "{}")).status).toBe(403);
    expect((await backend.report()).completed).toEqual([]);

    expect((await backend.submit("k1", "{}")).status).toBe(201);
    expect((await backend.report()).completed).toHaveLength(1);
  });

  it("応答を返さない指示では、成立させてから接続を切る", async () => {
    const backend = await start(answering({}));
    await backend.plan({ answer: "none" });

    await expect(backend.submit("k1", "{}")).rejects.toThrow("fetch failed");

    expect((await backend.report()).completed).toHaveLength(1);
  });

  it("途中で切る指示では、成立させてから読めない本文を返す", async () => {
    const backend = await start(answering({ id: "p" }, 201));
    await backend.plan({ answer: "cut" });

    const answered = await backend.submit("k1", "{}");

    expect(answered.status).toBe(201);
    await expect(answered.text()).resolves.toBe("{");
    expect((await backend.report()).completed).toHaveLength(1);
  });

  it("読めないと指示した経路だけを 503 にする", async () => {
    const backend = await start(answering({}));
    await backend.plan({ unreadable: COUPONS_PATH });

    expect((await backend.get(COUPONS_PATH)).status).toBe(503);
    expect((await backend.get("/v1/products")).status).toBe(200);
  });

  it("書き込みを断る指示では、届いた分を数えて断り、読み取りと数える操作は通す", async () => {
    const upstream = answering({});
    const backend = await start(upstream);
    await backend.plan({ refuseWrites: 503 });

    expect((await backend.write("/v1/carts/me/items/p")).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
    expect((await backend.get("/v1/carts/me/items/p")).status).toBe(200);
    expect((await backend.submit("k", "{}")).status).toBe(200);
    expect((await backend.report()).written).toEqual(["PUT /v1/carts/me/items/p"]);
  });

  it("利用者が見つからない応答は、そのまま中継する", async () => {
    const backend = await start(answering({ code: "NOT_FOUND" }, 404));

    const answered = await backend.get(`/v1/users/${USER_ID}`);

    expect(answered.status).toBe(404);
    await expect(answered.json()).resolves.toEqual({ code: "NOT_FOUND" });
  });

  it("キーもログインも無い送信は、空のまま数え、400 で断る", async () => {
    const backend = await start(answering({}));

    expect((await backend.submit(null, "{}", "")).status).toBe(400);

    await expect(backend.report("")).resolves.toEqual({
      sent: [{ operation: OPERATION.order, key: "", body: "{}" }],
      completed: [],
      written: [],
    });
  });

  it("中継先が失敗したら 502 を返す", async () => {
    const backend = await start(vi.fn<Upstream>().mockRejectedValue(new Error("届かない")));

    const answered = await backend.get("/v1/products", {});

    expect(answered.status).toBe(502);
    await expect(answered.json()).resolves.toEqual({ message: "Error: 届かない" });
  });

  it("使われているポートでは、始めずに失敗する", async () => {
    const upstream = answering({});
    const backend = await start(upstream);

    await expect(serveSubmissionBackend("127.0.0.1", backend.port, upstream)).rejects.toMatchObject(
      {
        code: "EADDRINUSE",
      },
    );
  });
});
