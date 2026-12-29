import { afterAll, describe, expect, it, vi } from "vitest";

import { findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";

import { serveWrite } from "../../../../vitest.setup.msw";
import { openHeld, sealHeld, sweepHeld } from "./held-submission";

vi.stubGlobal("location", new URL("http://localhost/"));

afterAll(() => {
  vi.unstubAllGlobals();
});

const { signal } = new AbortController();
const STOPPED = new Error("打ち切り");
const stopped = AbortSignal.abort(STOPPED);
const HELD_VALUE = { v: 1, at: 1000, round: 1, seal: "sealed" } as const;
const SEAL_URL = "http://localhost/api/submissions/held/seal";
const OPEN_URL = "http://localhost/api/submissions/held/open";
const SWEEP_URL = "http://localhost/api/submissions/held/sweep";
const SUBJECT = { operation: "op", target: null, person: "person-1" };
const kindOf = async (run: Promise<unknown>) =>
  findAppError(await run.catch((error: unknown) => error))?.kind;

describe("sealHeld", () => {
  const submission = { ...SUBJECT, key: "key-1", content: [["body", "本文"]] } as const;

  // ----- 正常系 -----
  it("送信を封の口へ渡し、保存する値と保存キーを返す", async () => {
    const requests = serveWrite("post", SEAL_URL, { key: "held-key", value: HELD_VALUE });

    expect(await sealHeld(submission, signal)).toEqual({ key: "held-key", value: HELD_VALUE });
    expect(requests).toHaveLength(1);
    expect(await requests[0]?.json()).toEqual(submission);
  });

  // ----- 異常系 -----
  it("打ち切りの合図が立っていれば、その理由で失敗する", async () => {
    serveWrite("post", SEAL_URL, { key: "held-key", value: HELD_VALUE });

    await expect(sealHeld(submission, stopped)).rejects.toBe(STOPPED);
  });

  it("保存できない形の値が返れば、失敗にする", async () => {
    serveWrite("post", SEAL_URL, { key: "held-key", value: { ...HELD_VALUE, v: 2 } });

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
    const requests = serveWrite("post", OPEN_URL, answer);

    expect(await openHeld(held, signal)).toEqual(answer);
    expect(requests).toHaveLength(1);
    expect(await requests[0]?.json()).toEqual(held);
  });

  // ----- 異常系 -----
  it("打ち切りの合図が立っていれば、その理由で失敗する", async () => {
    serveWrite("post", OPEN_URL, { kind: "settled" });

    await expect(openHeld(held, stopped)).rejects.toBe(STOPPED);
  });

  it.each([[{ kind: "unknown" }], [{ kind: "opened", key: "key-1" }]])(
    "知らない形の答え %j は、失敗にする",
    async (answer) => {
      serveWrite("post", OPEN_URL, answer);

      expect(await kindOf(openHeld(held, signal))).toBe(ErrorKind.INTERNAL);
    },
  );
});

describe("sweepHeld", () => {
  // ----- 正常系 -----
  it("時刻だけを掃除の口へ渡し、消してよいかの並びを返す", async () => {
    const requests = serveWrite("post", SWEEP_URL, { removable: [true, false] });

    expect(await sweepHeld([1, 2], signal)).toEqual([true, false]);
    expect(requests).toHaveLength(1);
    expect(await requests[0]?.json()).toEqual({ times: [1, 2] });
  });

  // ----- 異常系 -----
  it("打ち切りの合図が立っていれば、その理由で失敗する", async () => {
    serveWrite("post", SWEEP_URL, { removable: [true, false] });

    await expect(sweepHeld([1, 2], stopped)).rejects.toBe(STOPPED);
  });

  it.each([
    ["少ない", [true]],
    ["多い", [true, true, true]],
    ["真偽でない", [true, "true"]],
  ])("答えが%sなら、失敗にする", async (_, removable) => {
    serveWrite("post", SWEEP_URL, { removable });

    expect(await kindOf(sweepHeld([1, 2], signal))).toBe(ErrorKind.INTERNAL);
  });
});
