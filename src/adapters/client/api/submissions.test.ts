import { afterEach, describe, expect, it, vi } from "vitest";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { SCREEN_VIEWER_HEADER } from "@/model/viewer";

import { isStillSignedIn, openHeld, reportShown, sealHeld, sweepHeld } from "./submissions";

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

const { signal } = new AbortController();
const HELD_VALUE = { v: 1, at: 1000, round: 1, seal: "sealed" } as const;
const SUBJECT = { operation: "op", target: null, person: "person-1" };
const kindOf = async (run: Promise<unknown>) =>
  findAppError(await run.catch((error: unknown) => error))?.kind;

describe("sealHeld", () => {
  const submission = { ...SUBJECT, key: "key-1", content: [["body", "本文"]] } as const;

  // ----- 正常系 -----
  it("送信を封の口へ渡し、保存する値と保存キーを返す", async () => {
    const stub = stubFetch(async () => Response.json({ key: "held-key", value: HELD_VALUE }));

    expect(await sealHeld(submission, signal)).toEqual({ key: "held-key", value: HELD_VALUE });
    expect(stub).toHaveBeenCalledExactlyOnceWith(
      "/api/submissions/held/seal",
      expect.objectContaining({ body: JSON.stringify(submission), signal }),
    );
  });

  // ----- 異常系 -----
  it("保存できない形の値が返れば、失敗にする", async () => {
    stubFetch(async () => Response.json({ key: "held-key", value: { ...HELD_VALUE, v: 2 } }));

    expect(await kindOf(sealHeld(submission, signal))).toBe(ErrorKind.INTERNAL);
  });
});

describe("openHeld", () => {
  const held = { ...SUBJECT, heldKey: "held-key", value: HELD_VALUE };

  // ----- 正常系 -----
  it.each([
    [{ kind: "opened", key: "key-1", content: [["choices", ["a", "b"]]] }],
    [{ kind: "settled" }],
    [{ kind: "expired" }],
    [{ kind: "withheld" }],
  ])("預けた値を開ける口へ渡し、答え %j を返す", async (answer) => {
    const stub = stubFetch(async () => Response.json(answer));

    expect(await openHeld(held, signal)).toEqual(answer);
    expect(stub).toHaveBeenCalledExactlyOnceWith(
      "/api/submissions/held/open",
      expect.objectContaining({ body: JSON.stringify(held), signal }),
    );
  });

  // ----- 異常系 -----
  it.each([[{ kind: "unknown" }], [{ kind: "opened", key: "key-1" }]])(
    "知らない形の答え %j は、失敗にする",
    async (answer) => {
      stubFetch(async () => Response.json(answer));

      expect(await kindOf(openHeld(held, signal))).toBe(ErrorKind.INTERNAL);
    },
  );
});

describe("sweepHeld", () => {
  // ----- 正常系 -----
  it("時刻だけを掃除の口へ渡し、消してよいかの並びを返す", async () => {
    const stub = stubFetch(async () => Response.json({ removable: [true, false] }));

    expect(await sweepHeld([1, 2], signal)).toEqual([true, false]);
    expect(stub).toHaveBeenCalledExactlyOnceWith(
      "/api/submissions/held/sweep",
      expect.objectContaining({ body: JSON.stringify({ times: [1, 2] }), signal }),
    );
  });

  // ----- 異常系 -----
  it.each([
    ["少ない", [true]],
    ["多い", [true, true, true]],
    ["真偽でない", [true, "true"]],
  ])("答えが%sなら、失敗にする", async (_, removable) => {
    stubFetch(async () => Response.json({ removable }));

    expect(await kindOf(sweepHeld([1, 2], signal))).toBe(ErrorKind.INTERNAL);
  });
});
