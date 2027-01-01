import { describe, expect, it, vi } from "vitest";
import { ErrorKind } from "@/errors/error-kind";

import { failureOf } from "./failure";

describe("failureOf", () => {
  // ----- 正常系 -----
  it.each([
    [400, ErrorKind.INVALID_ARGUMENT],
    [401, ErrorKind.UNAUTHENTICATED],
    [403, ErrorKind.PERMISSION_DENIED],
    [404, ErrorKind.NOT_FOUND],
    [414, ErrorKind.URI_TOO_LONG],
    [503, ErrorKind.INTERNAL],
  ])("%i を分類する", (status, kind) => {
    expect(failureOf(new Response(null, { status })).kind).toBe(kind);
  });

  it("届ききっていない本文の受信を打ち切る", () => {
    const cancel = vi.fn();

    failureOf(new Response(new ReadableStream({ cancel }), { status: 404 }));

    expect(cancel).toHaveBeenCalledOnce();
  });

  // ----- 異常系 -----
  it.each([
    { situation: "終わらない", cancel: () => new Promise<void>(() => undefined) },
    { situation: "失敗する", cancel: () => Promise.reject(new TypeError("切断")) },
  ])("本文の打ち切りが$situationときも、待たずに分類を返す", ({ cancel }) => {
    const response = new Response(new ReadableStream({ cancel }), { status: 404 });

    expect(failureOf(response).kind).toBe(ErrorKind.NOT_FOUND);
  });

  it("本文をほかで読んでいる応答でも、分類を返す", () => {
    const response = new Response(new ReadableStream(), { status: 404 });
    response.body?.getReader();

    expect(failureOf(response).kind).toBe(ErrorKind.NOT_FOUND);
  });
});
