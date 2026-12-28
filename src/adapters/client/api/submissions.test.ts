import { afterEach, describe, expect, it, vi } from "vitest";

import { SCREEN_VIEWER_HEADER } from "@/model/submission-record";

import { isStillSignedIn, reportShown } from "./submissions";

const stubFetch = (fetchImpl: typeof fetch) => {
  const stub = vi.fn<typeof fetch>(fetchImpl);
  vi.stubGlobal("fetch", stub);

  return stub;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reportShown", () => {
  // ----- 正常系 -----
  it("見せた成立を、知らせの経路へ送る", async () => {
    const stub = stubFetch(async () => new Response(null, { status: 204 }));
    const notice = { operation: "op", ref: "ref-1", proof: "sealed" };

    await reportShown(notice);

    expect(stub).toHaveBeenCalledExactlyOnceWith(
      "/api/submissions/shown",
      expect.objectContaining({ body: JSON.stringify(notice) }),
    );
  });

  // ----- 異常系 -----
  it.each([
    ["通信の失敗", () => Promise.reject(new TypeError("失敗"))],
    ["断られた応答", async () => new Response(null, { status: 403 })],
  ])("%sでも投げない", async (_, respond) => {
    stubFetch(respond);

    await expect(reportShown({ operation: "op", ref: "ref-1" })).resolves.toBeUndefined();
  });
});

describe("isStillSignedIn", () => {
  // ----- 正常系 -----
  it.each([
    [204, true],
    [412, false],
  ])("画面を開いた人を載せて確かめる: %i", async (status, isSame) => {
    const stub = stubFetch(async () => new Response(null, { status }));

    expect(await isStillSignedIn("person-1")).toBe(isSame);
    expect(stub).toHaveBeenCalledExactlyOnceWith("/api/submissions/who", {
      headers: { [SCREEN_VIEWER_HEADER]: "person-1" },
    });
  });
});
