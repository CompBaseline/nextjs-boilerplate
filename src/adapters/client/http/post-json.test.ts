import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { postJson } from "./post-json";

const MARK = "mark-in-answer";
const schema = z.strictObject({ ok: z.boolean() });
const { signal } = new AbortController();

const stubFetch = (fetchImpl: typeof fetch) => {
  const stub = vi.fn<typeof fetch>(fetchImpl);
  vi.stubGlobal("fetch", stub);

  return stub;
};
const send = () => postJson("/api/thing", { text: MARK }, schema, signal);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("postJson", () => {
  // ----- 正常系 -----
  it("本文を JSON で送り、検証を通った答えを返す", async () => {
    const stub = stubFetch(async () => Response.json({ ok: true }));

    expect(await send()).toEqual({ ok: true });
    expect(stub).toHaveBeenCalledExactlyOnceWith("/api/thing", {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ text: MARK }),
      signal,
    });
  });

  // ----- 異常系 -----
  it.each([
    [412, ErrorKind.VIEWER_CHANGED],
    [413, ErrorKind.INTERNAL],
  ])("%i の応答は %s の失敗にする", async (status, kind) => {
    stubFetch(async () => new Response(null, { status }));

    const failure = await send().catch((error: unknown) => error);

    expect(findAppError(failure)?.kind).toBe(kind);
  });

  it("形の違う答えは、その中身も送った本文も残さずに internal にする", async () => {
    stubFetch(async () => Response.json({ ok: MARK, [MARK]: true }));

    const failure = await send().catch((error: unknown) => error);

    expect(findAppError(failure)?.kind).toBe(ErrorKind.INTERNAL);
    expect(inspect(failure, { depth: null })).toContain("/api/thing");
    expect(inspect(failure, { depth: null })).not.toContain(MARK);
  });

  it("通信の失敗は、そのまま伝える", async () => {
    const failure = new TypeError("失敗");
    stubFetch(() => Promise.reject(failure));

    await expect(send()).rejects.toBe(failure);
  });
});
