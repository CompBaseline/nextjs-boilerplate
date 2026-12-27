import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCompareClient } from "./compare-client";

const fetchStub = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchStub.mockReset();
  vi.stubGlobal("fetch", fetchStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createCompareClient", () => {
  it("合言葉を付けて PR を開く", async () => {
    fetchStub.mockResolvedValueOnce(Response.json({ key: "7:a:b" }));

    expect(await createCompareClient("abc").open(7)).toEqual({ key: "7:a:b" });
    expect(fetchStub).toHaveBeenCalledWith("/api/comparison", {
      method: "POST",
      headers: { "x-vrt-compare-token": "abc", "content-type": "application/json" },
      body: '{"pullRequest":7}',
    });
  });

  it("合言葉を付けて画像を取り、同じ画像は 1 度だけ取りに行く", async () => {
    fetchStub.mockResolvedValueOnce(new Response("画素"));
    const client = createCompareClient("abc");

    const [first, second] = await Promise.all([
      client.image("7:a:b", "x"),
      client.image("7:a:b", "x"),
    ]);

    expect(await first.text()).toBe("画素");
    expect(second).toBe(first);
    expect(fetchStub.mock.calls).toEqual([
      ["/api/image?key=7%3Aa%3Ab&sha=x", { headers: { "x-vrt-compare-token": "abc" } }],
    ]);
  });

  it("同じ比較の別の画像は、それぞれを 1 度ずつ取りに行く", async () => {
    fetchStub.mockImplementation(
      async (url) =>
        new Response(new URL(String(url), "http://viewer.example.test").searchParams.get("sha")),
    );
    const client = createCompareClient("abc");

    const blobs = await Promise.all(["x", "y", "x", "y"].map((sha) => client.image("7:a:b", sha)));

    expect(await Promise.all(blobs.map((blob) => blob.text()))).toEqual(["x", "y", "x", "y"]);
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it("別の比較を開いたら、前の画像を手放す", async () => {
    fetchStub.mockImplementation(async () => new Response("画素"));
    const client = createCompareClient("abc");

    await client.image("7:a:b", "x");
    await client.image("8:a:b", "x");
    await client.image("7:a:b", "x");

    expect(fetchStub).toHaveBeenCalledTimes(3);
  });

  it("取れなかった画像は、次に頼まれたら取り直す", async () => {
    fetchStub.mockRejectedValueOnce(new TypeError("切断"));
    fetchStub.mockResolvedValueOnce(new Response("画素"));
    const client = createCompareClient("abc");

    await expect(client.image("7:a:b", "x")).rejects.toThrow();
    expect(await (await client.image("7:a:b", "x")).text()).toBe("画素");
  });

  it("サーバーに届かなければ、確かめることを伝える", async () => {
    fetchStub.mockRejectedValueOnce(new TypeError("切断"));

    await expect(createCompareClient("abc").open(7)).rejects.toThrow(
      "サーバーに届きません。make vrt-compare が動いているか確かめてください。",
    );
  });

  it("サーバーが断った理由をそのまま伝える", async () => {
    fetchStub.mockResolvedValueOnce(Response.json({ message: "断りました" }, { status: 409 }));

    await expect(createCompareClient("abc").open(7)).rejects.toThrow("断りました");
  });

  it.each(["本文", "null", "7", "{}"])(
    "理由を読めない応答 %j では、status を伝える",
    async (body) => {
      fetchStub.mockResolvedValueOnce(new Response(body, { status: 500 }));

      await expect(createCompareClient("abc").open(7)).rejects.toThrow(
        "サーバーが 500 を返しました。",
      );
    },
  );

  it("開いている比較へコメントを送り、承認の判定を受け取る", async () => {
    fetchStub.mockResolvedValueOnce(Response.json({}));
    fetchStub.mockResolvedValueOnce(Response.json({ approved: true, message: "承認されています" }));
    const client = createCompareClient("abc");
    const comment = { path: "a.png", text: "余白", before: null, after: null };

    await client.comment("7:a:b", [comment]);
    expect(await client.approve("7:a:b")).toEqual({ approved: true, message: "承認されています" });

    const headers = { "x-vrt-compare-token": "abc", "content-type": "application/json" };
    expect(fetchStub.mock.calls).toEqual([
      [
        "/api/comments",
        { method: "POST", headers, body: JSON.stringify({ key: "7:a:b", comments: [comment] }) },
      ],
      ["/api/approval", { method: "POST", headers, body: '{"key":"7:a:b"}' }],
    ]);
  });

  it("片付けたら画像を手放し、サーバーにも伝える。届かなくても失敗にしない", async () => {
    fetchStub.mockResolvedValueOnce(new Response("画素"));
    const client = createCompareClient("abc");
    await client.image("7:a:b", "x");
    fetchStub.mockRejectedValueOnce(new TypeError("切断"));

    client.release();
    expect(fetchStub.mock.lastCall?.[0]).toBe("/api/release");

    fetchStub.mockResolvedValueOnce(new Response("新しい画素"));
    expect(await (await client.image("7:a:b", "x")).text()).toBe("新しい画素");
  });
});
