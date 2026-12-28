import { describe, expect, it } from "vitest";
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
});
