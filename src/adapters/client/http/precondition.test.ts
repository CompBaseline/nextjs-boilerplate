import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorKind } from "@/errors/error-kind";

import { holds } from "./precondition";

const answering = (status: number) =>
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("holds", () => {
  // ----- 正常系 -----
  it("前提を載せて尋ね、204 なら成り立つと答える", async () => {
    answering(204);

    expect(await holds("/api/ping", { "x-premise": "1" })).toBe(true);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/ping", { headers: { "x-premise": "1" } });
  });

  it("412 なら成り立たないと答える", async () => {
    answering(412);

    expect(await holds("/api/ping", {})).toBe(false);
  });

  // ----- 異常系 -----
  it.each([
    [200, ErrorKind.INTERNAL],
    [401, ErrorKind.UNAUTHENTICATED],
    [500, ErrorKind.INTERNAL],
  ])("%i なら、成り立つとも成り立たないとも言わずに落とす", async (status, kind) => {
    answering(status);

    await expect(holds("/api/ping", {})).rejects.toMatchObject({ kind });
  });
});
