import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "../../../baseline/lib/comparison";
import { createSession } from "./session";

function comparisonOf(pullRequest: number, ...shas: readonly string[]): Comparison {
  return {
    key: `key-${pullRequest}`,
    pullRequest,
    title: "題",
    merged: false,
    open: true,
    head: "c",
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

    expect(await session.open(1)).toEqual({ comparison: comparisonOf(1, "x"), opening: 1 });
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

  it.each([
    {
      name: "成功",
      settle: (first: PromiseWithResolvers<Comparison>) => first.resolve(comparisonOf(1, "old")),
    },
    {
      name: "失敗",
      settle: (first: PromiseWithResolvers<Comparison>) => first.reject(new Error("切断")),
    },
  ])("同じ PR を続けて開いたら、先に頼んだ分が遅れて$nameしても、後の比較を保つ", async (late) => {
    const first = deferred<Comparison>();
    const comparison = vi
      .fn<(pullRequest: number) => Promise<Comparison>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ...comparisonOf(1, "new"), key: "key-1-new" });
    const session = createSession({ comparison, image: async (sha) => Buffer.from(sha) });

    const opening = session.open(1);
    await session.open(1);
    late.settle(first);

    expect(await opening).toBe("superseded");
    expect(await session.image("key-1-new", "new")).toEqual(Buffer.from("new"));
  });

  it("いま開いている PR を読めなければ、その失敗を伝える", async () => {
    const session = createSession({
      comparison: async () => Promise.reject(new Error("切断")),
      image: async (sha) => Buffer.from(sha),
    });

    await expect(session.open(1)).rejects.toThrow("切断");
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

  it("開いている比較を、鍵が合うときだけ渡す", async () => {
    const session = createSession({
      comparison: async (n) => comparisonOf(n, "x"),
      image: async (sha) => Buffer.from(sha),
    });

    expect(session.opened("key-1")).toBeNull();
    await session.open(1);
    expect(session.opened("key-1")).toEqual(comparisonOf(1, "x"));
    expect(session.opened("key-2")).toBeNull();
  });

  it("片付けたら画像を手放し、開き直すと取り直す", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });
    await session.open(1);
    await session.image("key-1", "x");

    session.release(1);
    expect(session.opened("key-1")).toBeNull();
    expect(await session.image("key-1", "x")).toBe("switched");

    await session.open(1);
    await session.image("key-1", "x");
    expect(image).toHaveBeenCalledTimes(2);
  });

  it("前に開いた回の片付けでは、開き直した比較も画像も手放さない", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({ comparison: async (n) => comparisonOf(n, "x"), image });
    await session.open(1);
    await session.open(1);
    await session.image("key-1", "x");

    session.release(1);

    expect(session.opened("key-1")).toEqual(comparisonOf(1, "x"));
    await session.image("key-1", "x");
    expect(image).toHaveBeenCalledOnce();
  });

  it("次の PR を読み込む間に片付けたら、いまの画像を手放し、読み込んだ結果は開く", async () => {
    const waiting = deferred<Comparison>();
    const session = createSession({
      comparison: (n) => (n === 1 ? Promise.resolve(comparisonOf(1, "x")) : waiting.promise),
      image: async (sha) => Buffer.from(sha),
    });
    await session.open(1);
    const opening = session.open(2);

    session.release(1);
    expect(session.opened("key-1")).toBeNull();
    expect(await session.image("key-1", "x")).toBe("switched");
    waiting.resolve(comparisonOf(2, "y"));

    expect(await opening).toEqual({ comparison: comparisonOf(2, "y"), opening: 2 });
    expect(session.opened("key-2")).toEqual(comparisonOf(2, "y"));
  });

  it("次の PR を開けなかった後でも、いまの画像を片付けられる", async () => {
    const image = vi.fn(async (sha: string) => Buffer.from(sha));
    const session = createSession({
      comparison: async (n) => {
        if (n === 2) throw new Error("見つかりません");
        return comparisonOf(n, "x");
      },
      image,
    });
    await session.open(1);
    await session.image("key-1", "x");
    await expect(session.open(2)).rejects.toThrow("見つかりません");

    session.release(1);

    expect(session.opened("key-1")).toBeNull();
    await session.open(1);
    await session.image("key-1", "x");
    expect(image).toHaveBeenCalledTimes(2);
  });
});
