import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { type IncomingMessage, request as plainRequest } from "node:http";
import type { RequestOptions } from "node:https";
import { Duplex } from "node:stream";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createSignInTransport } from "./sign-in-transport";

const config = { origin: "https://auth.example.test", caFile: "/test/ca", keyFile: "/test/key" };
const url = `${config.origin}/v1/sign-ins`;
const init = { method: "POST", body: JSON.stringify({ name: "テスト" }) };
const ca = Buffer.from("test-ca");

class Incoming extends EventEmitter {
  statusCode: number | undefined = 200;
  headers = { "retry-after": "2", "set-cookie": ["a=b"] };
  destroyed = false;
  readonly destroy = vi.fn((error?: Error) => {
    this.destroyed = true;
    if (error === undefined) return;
    process.nextTick(() => {
      if (this.listenerCount("error") > 0) this.emit("error", error);
    });
  });
}

const { request, readFile, credential, createServiceCredential } = vi.hoisted(() => {
  const readCredential = vi.fn<() => Promise<string>>();
  return {
    request:
      vi.fn<
        (
          url: URL,
          options: RequestOptions,
          receive: (incoming: Incoming | IncomingMessage) => void,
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

function respond(status: number | undefined, ...events: (Buffer | Error)[]) {
  return arrive(status, ...events, "end");
}

function arrive(status: number | undefined, ...events: (Buffer | Error | "end")[]) {
  const incoming = new Incoming();
  incoming.statusCode = status;
  const delivered: string[] = [];
  const end = vi.fn();
  const deliver = (receive: (incoming: Incoming) => void) => {
    process.nextTick(() => {
      receive(incoming);
      for (const event of events) {
        if (incoming.destroyed) return;
        if (event instanceof Error) {
          incoming.destroy(event);
          return;
        }
        delivered.push(event === "end" ? "end" : "data");
        incoming.emit(event === "end" ? "end" : "data", event);
      }
    });
  };
  request.mockImplementationOnce((_url, _options, receive) =>
    Object.assign(new EventEmitter(), { end: end.mockImplementation(() => deliver(receive)) }),
  );
  return { end, incoming, delivered };
}

function answerOverWire(raw: string, { closes }: { closes: boolean }) {
  const finished = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<unknown>();
  const socket = new Duplex({
    read: () => undefined,
    write(_chunk, _encoding, done) {
      done();
      this.push(raw);
      if (closes) this.push(null);
    },
  });
  onTestFinished(() => {
    socket.destroy();
  });
  request.mockImplementationOnce((_url, { method, headers, signal }, receive) =>
    plainRequest({ method, headers, signal, createConnection: () => socket }, (incoming) => {
      incoming.once("close", finished.resolve);
      receive(incoming);
    }).once("error", failed.resolve),
  );
  return { socket, finished: finished.promise, failed: failed.promise };
}

async function expectRejection(sent: Promise<Response>, error: Error) {
  const onRejected = vi.fn();
  sent.catch(onRejected);
  await vi.waitFor(() => {
    expect(onRejected).toHaveBeenCalledOnce();
  });
  expect(onRejected.mock.lastCall?.[0]).toBe(error);
}

function collectUncaught(): unknown[] {
  const uncaught: unknown[] = [];
  const note = (error: unknown) => {
    uncaught.push(error);
  };
  process.on("uncaughtException", note);
  onTestFinished(() => {
    process.off("uncaughtException", note);
  });
  return uncaught;
}

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  vi.resetAllMocks();
  readFile.mockResolvedValue(ca);
  credential.mockResolvedValue("test-credential");
});

describe("createSignInTransport", () => {
  // ----- 正常系 -----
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

  it("CA を読めなかったら要求を送らずに失敗し、次の要求で読み直す", async () => {
    const error = new Error("CA を読み込めません");
    readFile.mockRejectedValueOnce(error);
    respond(200);
    respond(200);
    const send = createSignInTransport(config);

    await expect(Promise.allSettled([send(url, init), send(url, init)])).resolves.toEqual([
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
    ]);
    expect(readFile).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();

    await send(url, init);
    await send(url, init);
    expect(readFile).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[1].ca).toBe(ca);
  });

  it("資格情報だけを作れなかったら、次の要求で CA は読み直さない", async () => {
    const error = new Error("鍵を読み込めません");
    credential.mockRejectedValueOnce(error);
    respond(200);
    const send = createSignInTransport(config);

    await expect(send(url, init)).rejects.toBe(error);
    await send(url, init);

    expect(readFile).toHaveBeenCalledOnce();
    expect(credential).toHaveBeenCalledTimes(2);
  });

  it("資格情報に続いて CA も失敗したら、次の要求で両方を読み直す", async () => {
    const reading = Promise.withResolvers<Buffer>();
    readFile.mockReturnValueOnce(reading.promise);
    credential.mockRejectedValueOnce(new Error("鍵を読み込めません"));
    respond(200);
    const send = createSignInTransport(config);

    await expect(send(url, init)).rejects.toThrow("鍵を読み込めません");
    reading.reject(new Error("CA を読み込めません"));
    await nextTurn();
    await expect(send(url, init)).resolves.toMatchObject({ status: 200 });

    expect(readFile).toHaveBeenCalledTimes(2);
    expect(credential).toHaveBeenCalledTimes(2);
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

  it("本文が届く前に応答を返し、届いた分から読ませる", async () => {
    const { incoming } = arrive(200);
    const response = await createSignInTransport(config)(url, init);
    const reader = response.body?.getReader();

    incoming.emit("data", Buffer.from("a"));
    await expect(reader?.read()).resolves.toMatchObject({ value: new Uint8Array([97]) });

    incoming.emit("end");
    await expect(reader?.read()).resolves.toMatchObject({ done: true });
  });

  it("実際の接続で届いた本文を、最後まで読み切る", async () => {
    const { socket } = answerOverWire("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nab", {
      closes: false,
    });
    const response = await createSignInTransport(config)(url, init);

    expect(socket.destroyed).toBe(false);
    await expect(response.text()).resolves.toBe("ab");
  });

  it("本文が届き切った後に送信側が失敗しても、本文を読み切れる", async () => {
    const { failed } = answerOverWire("HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\na??", {
      closes: false,
    });
    const response = await createSignInTransport(config)(url, init);

    await expect(failed).resolves.toMatchObject({ code: "HPE_INVALID_CONSTANT" });
    await expect(response.text()).resolves.toBe("a");
  });

  it("受け取りをやめたのと同時に残りが届き切っても、捕まらない例外を出さない", async () => {
    const { socket, finished } = answerOverWire("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\na", {
      closes: false,
    });
    const uncaught = collectUncaught();
    const response = await createSignInTransport(config)(url, init);
    const reader = response.body?.getReader();
    await reader?.read();

    socket.push("b");
    await reader?.cancel();
    await finished;
    await nextTurn();

    expect(uncaught).toEqual([]);
  });

  it.each([
    { name: "届いた後に", chunks: ["a"] },
    { name: "届く前に", chunks: [] },
  ])("本文が$name読む側が受け取りをやめたら、受信を止める", async ({ chunks }) => {
    const { incoming } = arrive(200, ...chunks.map((text) => Buffer.from(text)));
    const response = await createSignInTransport(config)(url, init);

    await response.body?.cancel();

    expect(incoming.destroy).toHaveBeenCalledOnce();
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

  it("ステータスがない応答は502にする", async () => {
    respond(undefined);
    expect((await createSignInTransport(config)(url, init)).status).toBe(502);
  });

  it.each([
    { status: 200, name: "合計65537バイトに達したら", size: 1 },
    { status: 299, name: "合計65537バイトに達したら", size: 1 },
    { status: 200, name: "上限を一度に飛び越えたら", size: 2 },
  ])("$status の本文が$name、受信を止めて読む側を失敗させる", async ({ status, size }) => {
    const { incoming, delivered } = respond(
      status,
      Buffer.alloc(65536),
      Buffer.alloc(size),
      Buffer.from("b"),
    );
    const response = await createSignInTransport(config)(url, init);

    expect(response.status).toBe(status);
    await expect(response.text()).rejects.toThrow("認証の応答が上限を超えました");
    expect(incoming.destroy).toHaveBeenCalledOnce();
    expect(delivered).toEqual(["data", "data"]);
  });

  it.each([
    { name: "上限を 1 バイト超えて", length: 65537 },
    { name: "上限の 2 倍で", length: 131072 },
  ])(
    "本文が$name届き切っても、読む側の失敗のほかに、捕まらない例外を出さない",
    async ({ length }) => {
      const { finished } = answerOverWire(
        `HTTP/1.1 200 OK\r\nContent-Length: ${length}\r\n\r\n${"a".repeat(length)}`,
        { closes: false },
      );

      const uncaught = collectUncaught();
      const response = await createSignInTransport(config)(url, init);

      await expect(response.text()).rejects.toThrow("認証の応答が上限を超えました");
      await finished;
      await nextTurn();

      expect(uncaught).toEqual([]);
    },
  );

  it.each([200, 299])(
    "%i の本文が途中で切れたら、status を返してから読む側を失敗させる",
    async (status) => {
      const reset = new Error("切断");
      respond(status, Buffer.from("a"), reset);
      const response = await createSignInTransport(config)(url, init);

      expect(response.status).toBe(status);
      await expect(response.text()).rejects.toBe(reset);
    },
  );

  it.each([300, 302, 401, 429, 503, 599])(
    "%i は、本文を読まずに受信を止め、status とヘッダーを返す",
    async (status) => {
      const { incoming, delivered } = respond(status, Buffer.from('{"code":"wait"}'));
      const response = await createSignInTransport(config)(url, init);

      expect(response.status).toBe(status);
      expect(response.headers.get("retry-after")).toBe("2");
      expect(response.body).toBeNull();
      expect(incoming.destroy).toHaveBeenCalledOnce();
      expect(delivered).toEqual([]);
    },
  );

  it.each([199, 600])("範囲外の status %i は、受信を止めて失敗にする", async (status) => {
    const { incoming } = respond(status);

    await expect(createSignInTransport(config)(url, init)).rejects.toThrow(
      "認証の応答の status が範囲外です",
    );
    expect(incoming.destroy).toHaveBeenCalledOnce();
  });

  it("101 を受けて接続が閉じたら、失敗にする", async () => {
    answerOverWire(
      "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n",
      { closes: true },
    );

    await expect(createSignInTransport(config)(url, init)).rejects.toThrow(
      "認証の応答がありません",
    );
  });

  it("宣言した長さの前に接続が閉じたら、status を返してから読む側を失敗させ、受信を止める", async () => {
    const { socket } = answerOverWire("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\na", {
      closes: true,
    });
    const response = await createSignInTransport(config)(url, init);

    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toMatchObject({ code: "ECONNRESET" });
    expect(socket.destroyed).toBe(true);
  });

  it("応答を受けた後に中断したら、受けた status を保ち、読む側を失敗させて受信を止める", async () => {
    const { socket } = answerOverWire("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\na", {
      closes: false,
    });
    const abort = new AbortController();
    const response = await createSignInTransport(config)(url, { ...init, signal: abort.signal });

    const reader = response.body?.getReader();
    await expect(reader?.read()).resolves.toMatchObject({ value: new Uint8Array([97]) });
    expect(socket.destroyed).toBe(false);

    abort.abort();

    expect(response.status).toBe(200);
    await expect(reader?.read()).rejects.toMatchObject({ code: "ECONNRESET" });
    expect(socket.destroyed).toBe(true);
  });

  it("送信エラーを呼び出し元に返す", async () => {
    const error = new Error("送信失敗");
    const outgoing = new EventEmitter();
    outgoing.on("error", () => undefined);
    request.mockReturnValueOnce(
      Object.assign(outgoing, {
        end: () => process.nextTick(() => outgoing.emit("error", error)),
      }),
    );
    await expectRejection(createSignInTransport(config)(url, init), error);
  });
});
