import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorKind } from "@/errors/error-kind";

import { deliver } from "./deliver";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("deliver", () => {
  // ----- 正常系 -----
  it("本文を JSON で、画面を離れても届く送り方で送る", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchImpl);

    await deliver("/api/ping", { ok: true });

    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith("/api/ping", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"ok":true}',
      keepalive: true,
    });
  });

  // ----- 異常系 -----
  it.each([
    [403, ErrorKind.PERMISSION_DENIED],
    [500, ErrorKind.INTERNAL],
  ])("%i の応答は分類で落とす", async (status, kind) => {
    vi.stubGlobal("fetch", async () => new Response(null, { status }));

    await expect(deliver("/api/ping", {})).rejects.toMatchObject({ kind });
  });
});
