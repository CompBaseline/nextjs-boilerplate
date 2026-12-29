import { beforeEach, describe, expect, it, vi } from "vitest";

const sweepHeld = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ sweepHeld }));

import { POST } from "./route";

const MARK = 987_654_321;

const requestWith = (body: string, contentType = "application/json") =>
  new Request("http://localhost/api/submissions/held/sweep", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
const ask = (asked: object) => POST(requestWith(JSON.stringify(asked)));

beforeEach(() => {
  sweepHeld.mockReset().mockImplementation((times: readonly number[]) => times.map(() => false));
});

describe("POST", () => {
  // ----- 正常系 -----
  it("消してよいかの並びだけを返す", async () => {
    sweepHeld.mockReturnValue([true, false]);

    const response = await ask({ times: [1, MARK] });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ removable: [true, false] });
    expect(sweepHeld).toHaveBeenCalledExactlyOnceWith([1, MARK]);
  });

  it("いちばん大きい時刻でも 50 個までは受け取り、51 個は 400 で断る", async () => {
    const times = (count: number) => Array.from({ length: count }, () => Number.MAX_SAFE_INTEGER);

    expect((await ask({ times: times(50) })).status).toBe(200);
    expect((await ask({ times: times(51) })).status).toBe(400);
  });

  it("2 KiB ちょうどの本文は受け取る", async () => {
    const body = JSON.stringify({ times: [MARK] }).padEnd(2 * 1024);

    expect((await POST(requestWith(body))).status).toBe(200);
    expect(sweepHeld).toHaveBeenCalledExactlyOnceWith([MARK]);
  });

  // ----- 異常系 -----
  it.each([
    ["JSON を名乗らない本文", "{}", "text/plain", 415],
    ["2 KiB を超える本文", " ".repeat(2 * 1024 + 1), "application/json", 413],
    ["JSON として読めない本文", "{", "application/json", 400],
  ])("%sは断る", async (_, body, contentType, status) => {
    expect((await POST(requestWith(body, contentType))).status).toBe(status);
  });

  it.each([
    ["時刻が無い", {}],
    ["負の時刻", { times: [-MARK] }],
    ["整数でない時刻", { times: [MARK + 0.5] }],
    ["文字列の時刻", { times: [String(MARK)] }],
    ["知らない欄", { times: [MARK], person: "person-1" }],
  ])("%s頼みは、受け取った値を載せずに 400 で断る", async (_, asked) => {
    const response = await ask(asked);

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(String(MARK));
    expect(sweepHeld).not.toHaveBeenCalled();
  });
});
