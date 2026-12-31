import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

const sealHeld = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ sealHeld }));

import { POST } from "./route";

const MARK = "mark-in-request";
const ASKED = {
  operation: "op",
  target: null,
  key: "00000000-0000-4000-8000-000000000001",
  content: [
    ["body", MARK],
    ["choices", ["a", MARK]],
  ],
  person: MARK,
};
const VALUE = { v: 1, at: 1000, round: 1, seal: "sealed" };

const requestWith = (body: string, contentType = "application/json") =>
  new Request("http://localhost/api/submissions/held/seal", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
const ask = (asked: object) => POST(requestWith(JSON.stringify(asked)));
const sizedBody = (bytes: number) => {
  const empty = JSON.stringify({ ...ASKED, content: [["body", ""]] });

  return JSON.stringify({ ...ASKED, content: [["body", "a".repeat(bytes - empty.length)]] });
};

beforeEach(() => {
  sealHeld.mockReset().mockResolvedValue({ kind: "sealed", key: "held-key", value: VALUE });
});

describe("POST", () => {
  // ----- 正常系 -----
  it("封をした値と保存キーを返す", async () => {
    const response = await ask(ASKED);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ key: "held-key", value: VALUE });
    expect(sealHeld).toHaveBeenCalledExactlyOnceWith(ASKED);
  });

  it("32 KiB ちょうどの本文は受け取り、1 バイト超えたら 413 で断る", async () => {
    expect((await POST(requestWith(sizedBody(32 * 1024)))).status).toBe(200);
    expect((await POST(requestWith(sizedBody(32 * 1024 + 1)))).status).toBe(413);
    expect(sealHeld).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it("JSON を名乗らない本文は 415 で断る", async () => {
    expect((await POST(requestWith(JSON.stringify(ASKED), "text/plain"))).status).toBe(415);
  });

  it.each([
    ["知らない欄", { ...ASKED, [MARK]: 1 }],
    ["UUID でないキー", { ...ASKED, key: MARK }],
    ["UUID でない対象", { ...ASKED, target: MARK }],
    ["対象の欄が無い", { ...ASKED, target: undefined }],
    ["文字列でない欄の値", { ...ASKED, content: [["body", 1]] }],
    ["文字列の並びでない欄の値", { ...ASKED, content: [["body", [1]]] }],
    ["形も人も読めない", { person: 1 }],
  ])("%s頼みは、中へ渡さずに 400 で断る", async (_, asked) => {
    const response = await ask(asked);

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(MARK);
    expect(sealHeld).not.toHaveBeenCalled();
  });

  it("画面を開いた人の値が無い頼みは、人が違うものとして中で断らせる", async () => {
    sealHeld.mockResolvedValue({ kind: "person-mismatch" });

    expect((await ask({ ...ASKED, person: undefined })).status).toBe(412);
    expect(sealHeld).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ person: undefined }),
    );
  });

  it.each([
    ["malformed", 400],
    ["forbidden", 403],
  ])("%s は %i で返す", async (kind, status) => {
    sealHeld.mockResolvedValue({ kind });

    const response = await ask(ASKED);

    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(MARK);
  });

  it("人が違えば、本文の無い 412 で返す", async () => {
    sealHeld.mockResolvedValue({ kind: "person-mismatch" });

    const response = await ask(ASKED);

    expect(response.status).toBe(412);
    expect(await response.text()).toBe("");
  });

  it.each([
    ["分類のある失敗", createAppError(ErrorKind.UNAVAILABLE), 503],
    ["分類の無い失敗", new Error(MARK), 500],
  ])("%sは、受け取った値を載せずに返す", async (_, failure, status) => {
    sealHeld.mockRejectedValue(failure);

    const response = await ask(ASKED);

    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(MARK);
  });
});
