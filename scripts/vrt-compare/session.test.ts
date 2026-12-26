import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "../../baseline/lib/comparison";
import { createSession } from "./session";

function comparisonOf(pullRequest: number, ...shas: readonly string[]): Comparison {
  return {
    key: `key-${pullRequest}`,
    pullRequest,
    title: "題",
    merged: false,
    before: "a",
    after: "b",
    movement: "moved",
    pointerPullRequest: null,
    images: shas.map((sha) => ({ path: `${sha}.png`, kind: "added", before: null, after: sha })),
  };
}

function deferred<T>() {
  return Promise.withResolvers<T>();
}

describe("createSession", () => {
  it("開いた PR の画像を返し、同じ画像は 1 度だけ取りに行く", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });

    expect(await session.open(1)).toEqual(comparisonOf(1, "x"));
    expect(await session.image("key-1", "x")).toEqual(Buffer.from("x"));
    expect(await session.image("key-1", "x")).toEqual(Buffer.from("x"));
    expect(image).toHaveBeenCalledTimes(1);
  });

  it("PR を開く前と、別の PR の鍵では、画像を返さない", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });

    expect(await session.image("key-1", "x")).toBe("switched");
    await session.open(1);
    expect(await session.image("key-2", "x")).toBe("switched");
    expect(image).not.toHaveBeenCalled();
  });

  it("一覧に無い画像は取りに行かない", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });
    await session.open(1);

    expect(await session.image("key-1", "y")).toBe("unlisted");
    expect(image).not.toHaveBeenCalled();
  });

  it("変更前と変更後のどちらの画像も、それぞれの中身を返す", async () => {
    const session = createSession({
      comparison: async (n) => ({
        ...comparisonOf(n),
        images: [
          { path: "changed.png", kind: "changed", before: "old", after: "new" },
          { path: "removed.png", kind: "removed", before: "gone", after: null },
        ],
      }),
      image: async (sha) => Buffer.from(sha),
    });
    await session.open(1);

    for (const sha of ["old", "new", "gone"]) {
      expect(await session.image("key-1", sha)).toEqual(Buffer.from(sha));
    }
  });

  it("別の PR を開いたら、使わなくなった画像だけを手放す", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const shas: Readonly<Record<number, readonly string[]>> = { 1: ["x", "both"], 2: ["both"] };
    const session = createSession({
      comparison: async (n) => comparisonOf(n, ...(shas[n] ?? [])),
      image,
    });

    await session.open(1);
    await session.image("key-1", "x");
    await session.image("key-1", "both");
    await session.open(2);
    await session.image("key-2", "both");
    await session.open(1);
    await session.image("key-1", "x");

    expect(image.mock.calls.map(([sha]) => sha)).toEqual(["x", "both", "x"]);
  });

  it("開いている途中で別の PR を開いたら、先の結果を使わない", async () => {
    const first = deferred<Comparison>();
    const session = createSession({
      comparison: (n) => (n === 1 ? first.promise : Promise.resolve(comparisonOf(n, "y"))),
      image: async (sha) => Buffer.from(sha),
    });

    const opening = session.open(1);
    await session.open(2);
    first.resolve(comparisonOf(1, "x"));

    expect(await opening).toBe("superseded");
    expect(await session.image("key-2", "y")).toEqual(Buffer.from("y"));
  });

  it("別の PR を挟んで同じ PR を開き直したら、最初に頼んだ結果で新しい比較を上書きしない", async () => {
    const stale = deferred<Comparison>();
    const comparison = vi
      .fn<(pullRequest: number) => Promise<Comparison>>()
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(comparisonOf(2, "y"))
      .mockResolvedValueOnce({ ...comparisonOf(1, "new"), key: "key-1-new" });
    const session = createSession({ comparison, image: async (sha) => Buffer.from(sha) });

    const opening = session.open(1);
    await session.open(2);
    await session.open(1);
    stale.resolve(comparisonOf(1, "old"));

    expect(await opening).toBe("superseded");
    expect(await session.image("key-1-new", "new")).toEqual(Buffer.from("new"));
  });

  it("取れなかった画像は、次に頼まれたら取り直す", async () => {
    const image = vi
      .fn<(sha: string) => Promise<Buffer>>()
      .mockRejectedValueOnce(new Error("切断"))
      .mockResolvedValueOnce(Buffer.from("x"));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });
    await session.open(1);

    await expect(session.image("key-1", "x")).rejects.toThrow("切断");
    expect(await session.image("key-1", "x")).toEqual(Buffer.from("x"));
  });

  it("手放した取得が後から失敗しても、取り直した画像を消さない", async () => {
    const abandoned = deferred<Buffer>();
    const image = vi
      .fn<(sha: string) => Promise<Buffer>>()
      .mockReturnValueOnce(abandoned.promise)
      .mockResolvedValueOnce(Buffer.from("x"));
    const session = createSession({
      comparison: async (n) => comparisonOf(n, ...(n === 1 ? ["x"] : [])),
      image,
    });

    await session.open(1);
    const first = session.image("key-1", "x");
    await session.open(2);
    await session.open(1);
    await session.image("key-1", "x");
    abandoned.reject(new Error("切断"));
    await expect(first).rejects.toThrow("切断");

    expect(await session.image("key-1", "x")).toEqual(Buffer.from("x"));
    expect(image).toHaveBeenCalledTimes(2);
  });
});
