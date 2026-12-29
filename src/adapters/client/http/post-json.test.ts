import { inspect } from "node:util";
import { afterAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { serveNoResponseOnce, serveStatus, serveWrite } from "../../../../vitest.setup.msw";
import { postJson } from "./post-json";

const MARK = "mark-in-answer";
const schema = z.strictObject({ ok: z.boolean() });
const { signal } = new AbortController();

const THING_URL = "http://localhost/api/thing";
vi.stubGlobal("location", new URL("http://localhost/"));

const send = (stop = signal) => postJson("/api/thing", { text: MARK }, schema, stop);

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("postJson", () => {
  // ----- 正常系 -----
  it("本文を JSON で送り、検証を通った答えを返す", async () => {
    const requests = serveWrite("post", THING_URL, { ok: true });

    expect(await send()).toEqual({ ok: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.get("accept")).toBe("application/json");
    expect(requests[0]?.headers.get("content-type")).toBe("application/json");
    expect(await requests[0]?.json()).toEqual({ text: MARK });
  });

  // ----- 異常系 -----
  it.each([
    [412, ErrorKind.VIEWER_CHANGED],
    [413, ErrorKind.INTERNAL],
  ])("%i の応答は %s の失敗にする", async (status, kind) => {
    serveStatus("post", THING_URL, status);

    const failure = await send().catch((error: unknown) => error);

    expect(findAppError(failure)?.kind).toBe(kind);
  });

  it("形の違う答えは、その中身も送った本文も残さずに internal にする", async () => {
    serveWrite("post", THING_URL, { ok: MARK, [MARK]: true });

    const failure = await send().catch((error: unknown) => error);

    expect(findAppError(failure)?.kind).toBe(ErrorKind.INTERNAL);
    expect(inspect(failure, { depth: null })).toContain("/api/thing");
    expect(inspect(failure, { depth: null })).not.toContain(MARK);
  });

  it("通信の失敗は、そのまま伝える", async () => {
    serveNoResponseOnce("post", THING_URL);

    await expect(send()).rejects.toBeInstanceOf(TypeError);
  });

  it("打ち切ったら、打ち切りの理由をそのまま伝える", async () => {
    serveWrite("post", THING_URL, { ok: true });
    const reason = new Error("打ち切り");

    await expect(send(AbortSignal.abort(reason))).rejects.toBe(reason);
  });
});
