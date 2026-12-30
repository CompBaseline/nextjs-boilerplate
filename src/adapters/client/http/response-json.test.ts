import { inspect } from "node:util";
import { describe, expect, it } from "vitest";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { readJson } from "./response-json";

describe("readJson", () => {
  // ----- 正常系 -----
  it("本文を JSON として読む", async () => {
    expect(await readJson(new Response('{"ok":true}'), "/api/thing")).toEqual({ ok: true });
  });

  // ----- 異常系 -----
  it("読めない本文は、送り先と status だけを残して internal にする", async () => {
    const response = new Response("secret-body", { status: 200 });

    const failure = await readJson(response, "/api/thing?q=secret-query").catch(
      (error: unknown) => error,
    );

    expect(findAppError(failure)?.kind).toBe(ErrorKind.INTERNAL);
    const shown = inspect(failure, { depth: null });
    expect(shown).toContain("/api/thing");
    expect(shown).toContain("200");
    expect(shown).not.toContain("secret");
  });

  it("本文の途中の打ち切りは、そのまま伝える", async () => {
    const aborted = new DOMException("打ち切り", "AbortError");
    const body = new ReadableStream({
      start(controller) {
        controller.error(aborted);
      },
    });

    await expect(readJson(new Response(body), "/api/thing")).rejects.toBe(aborted);
  });
});
