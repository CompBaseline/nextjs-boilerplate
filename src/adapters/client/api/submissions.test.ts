import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchSignedInPerson, reportShown } from "./submissions";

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

describe("fetchSignedInPerson", () => {
  // ----- 正常系 -----
  it.each(["person-1", null])("いまの人の照合値を返す: %s", async (person) => {
    stubFetch(async () => Response.json({ person }));

    expect(await fetchSignedInPerson()).toBe(person);
  });
});
