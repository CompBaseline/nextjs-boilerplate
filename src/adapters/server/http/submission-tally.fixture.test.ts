import { describe, expect, it, vi } from "vitest";

import { attempting, ignoreAttempts } from "./submission-tally.fixture";

describe("ignoreAttempts", () => {
  it("行方を受け取っても、何も返さない", () => {
    expect(ignoreAttempts("sent")).toBeUndefined();
  });
});

describe("attempting", () => {
  it("最後の引数へ行方を順に伝えてから、渡した値を返す", async () => {
    const observe = vi.fn();

    await expect(attempting("成立", "sent", "completed")("対象", observe)).resolves.toBe("成立");
    expect(observe.mock.calls).toEqual([["sent"], ["completed"]]);
  });

  it("エラーを渡すと、行方を伝えてから投げる", async () => {
    const observe = vi.fn();
    const error = new Error("断られた");

    await expect(attempting(error, "sent", "refused")(observe)).rejects.toBe(error);
    expect(observe.mock.calls).toEqual([["sent"], ["refused"]]);
  });

  it("最後の引数が関数でなければ、行方を伝えずに返す", async () => {
    const other = vi.fn();

    await expect(attempting(undefined, "sent")(other, "対象")).resolves.toBeUndefined();
    expect(other).not.toHaveBeenCalled();
  });
});
