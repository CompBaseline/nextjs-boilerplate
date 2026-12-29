import { afterEach, describe, expect, it, vi } from "vitest";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { openHeld, sealHeld, sweepHeld } from "./held-submission";

const stubFetch = (fetchImpl: typeof fetch) => {
  const stub = vi.fn<typeof fetch>(fetchImpl);
  vi.stubGlobal("fetch", stub);

  return stub;
};

afterEach(() => {
  vi.unstubAllGlobals();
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
