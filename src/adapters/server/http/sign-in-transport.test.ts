import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSignInTransport } from "./sign-in-transport";

const config = { origin: "https://auth.example.test", caFile: "/test/ca", keyFile: "/test/key" };
const url = `${config.origin}/v1/sign-ins`;
const init = { method: "POST", body: JSON.stringify({ name: "テスト" }) };
const ca = Buffer.from("test-ca");

class Incoming extends EventEmitter {
  statusCode: number | undefined = 200;
  headers = { "retry-after": "2", "set-cookie": ["a=b"] };
  outgoing: EventEmitter | undefined;
  destroyed = false;
  readonly destroy = vi.fn(() => {
    this.destroyed = true;
  });
  abort(error: Error) {
    this.outgoing?.emit("error", error);
    if (this.listenerCount("error") > 0) this.emit("error", error);
  }
}

const { request, readFile, credential, createServiceCredential } = vi.hoisted(() => {
  const readCredential = vi.fn<() => Promise<string>>();
  return {
    request:
      vi.fn<
        (
          url: URL,
          options: RequestOptions,
          receive: (incoming: Incoming) => void,
        ) => EventEmitter & { end: (payload: string) => void }
      >(),
    readFile: vi.fn<() => Promise<Buffer>>(),
    credential: readCredential,
    createServiceCredential: vi.fn(() => readCredential),
  };
});

vi.mock("node:https", () => ({ request }));
vi.mock("node:fs/promises", () => ({ readFile }));
vi.mock("../auth/service-credential", () => ({ createServiceCredential }));

function respond(status: number | undefined, ...chunks: Buffer[]) {
  return arrive(status, chunks, (incoming) => incoming.emit("end"));
}

function arrive(
  status: number | undefined,
  chunks: readonly Buffer[],
  finish: (incoming: Incoming) => void,
) {
  const incoming = new Incoming();
  incoming.statusCode = status;
  const end = vi.fn();
  request.mockImplementationOnce((_url, _options, receive) => {
    const outgoing = new EventEmitter();
    incoming.outgoing = outgoing;
    return Object.assign(outgoing, {
      end: end.mockImplementation(() => {
        receive(incoming);
        for (const chunk of chunks) if (!incoming.destroyed) incoming.emit("data", chunk);
        if (!incoming.destroyed) finish(incoming);
      }),
    });
  });
  return { end, incoming };
}

beforeEach(() => {
  vi.clearAllMocks();
  readFile.mockResolvedValue(ca);
  credential.mockResolvedValue("test-credential");
});

describe("createSignInTransport", () => {
  it("専用CAと資格情報を指定し本文のバイト長と中断信号を渡す", async () => {
    const { end } = respond(200, Buffer.from("ab"), Buffer.from("cd"));
    const signal = new AbortController().signal;
    const response = await createSignInTransport(config)(url, {
      ...init,
      signal,
      headers: { cookie: "test=1" },
    });
    expect(createServiceCredential).toHaveBeenCalledWith(config.keyFile);
    expect(readFile).toHaveBeenCalledWith(config.caFile);
    expect(request).toHaveBeenCalledWith(
      new URL(url),
      {
        method: "POST",
        signal,
        ca,
        minVersion: "TLSv1.2",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(init.body),
          "X-Bff-Credential": "test-credential",
        },
      },
      expect.any(Function),
    );
    expect(end).toHaveBeenCalledWith(init.body);
    expect(response.status).toBe(200);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.has("set-cookie")).toBe(false);
    await expect(response.text()).resolves.toBe("abcd");
  });

  it("追加入力には同じCAを再利用し、資格情報は取り直す", async () => {
    respond(200);
    respond(200);
    credential.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    const send = createSignInTransport(config);
    await send(url, init);
    await send(`${url}/challenges`, init);
    expect(readFile).toHaveBeenCalledOnce();
    expect(request.mock.calls[1]?.[0].href).toBe(`${url}/challenges`);
    expect(request.mock.calls[1]?.[1].headers).toMatchObject({ "X-Bff-Credential": "second" });
  });

  it.each([204, 205, 304])("%i では本文を返さない", async (status) => {
    respond(status);
    const response = await createSignInTransport(config)(url, init);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  });

  it("分割応答の合計が65536バイトなら読み切る", async () => {
    const { incoming } = respond(200, Buffer.alloc(65535), Buffer.from("a"));
    const response = await createSignInTransport(config)(url, init);
    expect((await response.arrayBuffer()).byteLength).toBe(65536);
    expect(incoming.destroy).not.toHaveBeenCalled();
  });

  it("読む側が本文の受け取りをやめたら、受信を止める", async () => {
    const { incoming } = arrive(200, [Buffer.from("a")], () => undefined);
    const response = await createSignInTransport(config)(url, init);

    await response.body?.cancel();

    expect(incoming.destroy).toHaveBeenCalledOnce();
  });

  it("ステータスがない応答は502にする", async () => {
    respond(undefined);
    expect((await createSignInTransport(config)(url, init)).status).toBe(502);
  });

  // ----- 異常系 -----
  it.each([
    { name: "URLオブジェクト", input: new URL(url), options: init },
    { name: "設定なし", input: url, options: undefined },
    { name: "GET", input: url, options: { ...init, method: "GET" } },
    {
      name: "文字列以外の本文",
      input: url,
      options: { method: "POST", body: new URLSearchParams() },
    },
  ])("$name は送らない", async ({ input, options }) => {
    await expect(createSignInTransport(config)(input, options)).rejects.toThrow(
      "認証要求の形式が不正です",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    "https://other.example.test/v1/sign-ins",
    `${url}?mode=test`,
    `${url}#section`,
    "https://name@auth.example.test/v1/sign-ins",
    "https://:test@auth.example.test/v1/sign-ins",
    `${url}/other`,
  ])("許可されていない宛先 %s には送らない", async (input) => {
    await expect(createSignInTransport(config)(input, init)).rejects.toThrow(
      "認証の接続先が不正です",
    );
    expect(request).not.toHaveBeenCalled();
    expect(credential).not.toHaveBeenCalled();
  });

  it.each([200, 299])(
    "%i の本文が合計65537バイトに達したら、受信を止めて読む側を失敗させる",
    async (status) => {
      const { incoming } = respond(status, Buffer.alloc(65536), Buffer.from("a"), Buffer.from("b"));
      const response = await createSignInTransport(config)(url, init);

      expect(response.status).toBe(status);
      await expect(response.text()).rejects.toThrow("認証の応答が上限を超えました");
      expect(incoming.destroy).toHaveBeenCalledOnce();
    },
  );

  it.each([200, 299])(
    "%i の本文が途中で切れたら、status を返してから読む側を失敗させる",
    async (status) => {
      const reset = new Error("切断");
      arrive(status, [Buffer.from("a")], (incoming) => incoming.abort(reset));
      const response = await createSignInTransport(config)(url, init);

      expect(response.status).toBe(status);
      await expect(response.text()).rejects.toBe(reset);
    },
  );

  it.each([300, 302, 401, 429, 503, 599])(
    "%i は、本文を待たずに受信を止め、status とヘッダーを返す",
    async (status) => {
      const { incoming } = arrive(status, [], () => undefined);
      const response = await createSignInTransport(config)(url, init);
      incoming.abort(new Error("切断"));

      expect(response.status).toBe(status);
      expect(response.headers.get("retry-after")).toBe("2");
      expect(response.body).toBeNull();
      expect(incoming.destroy).toHaveBeenCalledOnce();
    },
  );

  it.each([199, 600])("範囲外の status %i は、受信を止めて失敗にする", async (status) => {
    const { incoming } = respond(status);

    await expect(createSignInTransport(config)(url, init)).rejects.toThrow(
      "認証の応答の status が範囲外です",
    );
    expect(incoming.destroy).toHaveBeenCalledOnce();
  });

  it("送信エラーを呼び出し元に返す", async () => {
    const error = new Error("送信失敗");
    const outgoing = new EventEmitter();
    request.mockReturnValueOnce(
      Object.assign(outgoing, { end: () => outgoing.emit("error", error) }),
    );
    await expect(createSignInTransport(config)(url, init)).rejects.toBe(error);
  });
});
