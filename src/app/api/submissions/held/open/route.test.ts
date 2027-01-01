import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

const openHeld = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ openHeld }));

import { POST } from "./route";

const MARK = "mark-in-request";
const ASKED = {
  operation: "op",
  target: null,
  heldKey: MARK,
  value: { v: 1, at: 1000, round: 1, seal: MARK },
  person: MARK,
};

const requestWith = (body: string, contentType = "application/json") =>
  new Request("http://localhost/api/submissions/held/open", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
const ask = (asked: object) => POST(requestWith(JSON.stringify(asked)));
const sizedBody = (bytes: number) => {
  const withSeal = (seal: string) => JSON.stringify({ ...ASKED, value: { ...ASKED.value, seal } });

  return withSeal("a".repeat(bytes - withSeal("").length));
};

beforeEach(() => {
  openHeld.mockReset().mockResolvedValue({ kind: "withheld" });
});

describe("POST", () => {
  // ----- 正常系 -----
  it.each([
    [{ kind: "opened", key: "key-1", content: [["body", "本文"]] }],
    [{ kind: "settled" }],
    [{ kind: "expired" }],
    [{ kind: "withheld" }],
  ])("答え %j をそのまま返す", async (result) => {
    openHeld.mockResolvedValue(result);

    const response = await ask(ASKED);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(result);
  });

  it("封の外の時刻と回数は、判断に渡さない", async () => {
    const named = {
      operation: "op",
      target: "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a60",
      heldKey: "held-key",
      person: "person",
    };

    await ask({ ...named, value: { ...ASKED.value, seal: "seal" } });

    expect(openHeld).toHaveBeenCalledExactlyOnceWith({ ...named, seal: "seal" });
  });

  it("64 KiB ちょうどの本文は受け取り、1 バイト超えたら 413 で断る", async () => {
    expect((await POST(requestWith(sizedBody(64 * 1024)))).status).toBe(200);
    expect((await POST(requestWith(sizedBody(64 * 1024 + 1)))).status).toBe(413);
    expect(openHeld).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it("JSON を名乗らない本文は 415 で断る", async () => {
    expect((await POST(requestWith(JSON.stringify(ASKED), "text/plain"))).status).toBe(415);
  });

  it.each([
    ["知らない欄", { ...ASKED, [MARK]: 1 }],
    ["UUID でない対象", { ...ASKED, target: MARK }],
    ["保存キーが無い", { ...ASKED, heldKey: undefined }],
    ["知らない版の値", { ...ASKED, value: { ...ASKED.value, v: 2 } }],
    ["封の無い値", { ...ASKED, value: { ...ASKED.value, seal: undefined } }],
  ])("%s頼みは、中へ渡さずに 400 で断る", async (_, asked) => {
    const response = await ask(asked);

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(MARK);
    expect(openHeld).not.toHaveBeenCalled();
  });

  it("操作と対象の組が合わなければ 400 で返す", async () => {
    openHeld.mockResolvedValue({ kind: "malformed" });

    expect((await ask(ASKED)).status).toBe(400);
  });

  it("人が違えば、本文の無い 412 で返す", async () => {
    openHeld.mockResolvedValue({ kind: "person-mismatch" });

    const response = await ask(ASKED);

    expect(response.status).toBe(412);
    expect(await response.text()).toBe("");
  });

  it("役割を失っていれば 403 で返す", async () => {
    openHeld.mockResolvedValue({ kind: "forbidden" });

    expect((await ask(ASKED)).status).toBe(403);
  });

  it("画面を開いた人の無い頼みも、人の照合へ渡す", async () => {
    openHeld.mockResolvedValue({ kind: "person-mismatch" });

    expect((await ask({ ...ASKED, person: undefined })).status).toBe(412);
    expect(openHeld.mock.calls[0]?.[0].person).toBeUndefined();
  });

  it.each([
    ["分類のある失敗", createAppError(ErrorKind.UNAVAILABLE), 503],
    ["分類の無い失敗", new Error(MARK), 500],
  ])("%sは、受け取った値を載せずに返す", async (_, failure, status) => {
    openHeld.mockRejectedValue(failure);

    const response = await ask(ASKED);

    expect(response.status).toBe(status);
    expect(await response.text()).not.toContain(MARK);
  });
});
