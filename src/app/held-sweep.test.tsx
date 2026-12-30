// @vitest-environment jsdom

import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createHeldValue } from "@/model/held-submission/held-value";

const { sweepHeld, usePathname } = vi.hoisted(() => ({
  sweepHeld: vi.fn<(times: readonly number[], signal: AbortSignal) => Promise<boolean[]>>(),
  usePathname: vi.fn(() => "/"),
}));

vi.mock("@/adapters/client/http/held-submission", () => ({ sweepHeld }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname,
}));
vi.mock("@/model/held-submission/operations", () => ({
  heldOperationRule: () => ({ sender: "member", hasTarget: false }),
}));

import { HeldSweep, subscribeSwept } from "./held-sweep";

const keyOf = (index: number) => `held-submission:${String(index).padStart(22, "p")}:plain`;

/** 封をした時刻が `at` の控えを置き、その保存キーを返す。 */
function putHeld(at: number): string {
  const key = keyOf(at);
  sessionStorage.setItem(key, JSON.stringify(createHeldValue(at, `sealed-${at}`)));

  return key;
}

/** 控えを読む部品の読み込みを `load` で見張る形で、掃除の部品を読み直す。 */
async function reloadSweep(load: () => void) {
  vi.resetModules();
  vi.doMock("@/model/held-submission/sweep", async (importOriginal) => {
    load();

    return importOriginal();
  });
  onTestFinished(() => vi.doUnmock("@/model/held-submission/sweep"));

  return import("./held-sweep");
}

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  usePathname.mockReturnValue("/");
  sweepHeld.mockImplementation((times) => Promise.resolve(times.map(() => false)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HeldSweep", () => {
  // ----- 期限を過ぎた控えがあるとき -----
  it("消してよいと言われた控えだけを消す", async () => {
    const old = putHeld(1000);
    const recent = putHeld(2000);
    sweepHeld.mockImplementation((times) => Promise.resolve(times.map((at) => at === 1000)));

    render(<HeldSweep />);

    await waitFor(() => expect(sessionStorage.getItem(old)).toBeNull());
    expect(sessionStorage.getItem(recent)).not.toBeNull();
  });

  it("壊れた控えは尋ねずに消し、ほかの用途の値には触れない", async () => {
    sessionStorage.setItem(keyOf(1), "{");
    sessionStorage.setItem("other", "{");

    render(<HeldSweep />);

    await waitFor(() => expect(sessionStorage.getItem(keyOf(1))).toBeNull());
    expect(sessionStorage.getItem("other")).toBe("{");
    expect(sweepHeld).not.toHaveBeenCalled();
  });

  it("答えを待つあいだに替わった控えは、消さず、消したとも知らせない", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    const key = putHeld(1000);
    const listener = vi.fn();
    onTestFinished(subscribeSwept(listener));
    sweepHeld.mockReturnValue(answer.promise);
    render(<HeldSweep />);
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());
    const next = JSON.stringify(createHeldValue(3000, "sealed-next"));
    sessionStorage.setItem(key, next);

    await act(async () => answer.resolve([true]));

    expect(sessionStorage.getItem(key)).toBe(next);
    expect(listener).not.toHaveBeenCalled();
  });

  it("50 件ずつ尋ね、途中で失敗したら、答えの来た分だけを消して、そこでやめる", async () => {
    for (let at = 1; at <= 101; at += 1) putHeld(at);
    sweepHeld
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => true)))
      .mockRejectedValueOnce(new Error("届きません"));

    render(<HeldSweep />);

    await waitFor(() => expect(sweepHeld).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(sweepHeld).toHaveBeenCalledTimes(2);
    expect(sessionStorage).toHaveLength(51);
  });

  it("51 件目からの答えでも、消してよいと言われた控えを消す", async () => {
    for (let at = 1; at <= 51; at += 1) putHeld(at);
    sweepHeld
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => false)))
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => true)));

    render(<HeldSweep />);

    await waitFor(() => expect(sessionStorage).toHaveLength(50));
    const [first = [], second = []] = sweepHeld.mock.calls.map(([times]) => times);
    expect(second).toHaveLength(1);
    expect(Object.keys(sessionStorage).sort()).toEqual(first.map(keyOf).sort());
  });

  // ----- 画面を移ったとき -----
  it("別の画面へ移るたびに、尋ね直す", async () => {
    putHeld(1000);
    const { rerender } = render(<HeldSweep />);
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());

    usePathname.mockReturnValue("/next");
    rerender(<HeldSweep />);

    await waitFor(() => expect(sweepHeld).toHaveBeenCalledTimes(2));
    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(true);
    expect(sweepHeld.mock.calls[1]?.[1].aborted).toBe(false);
  });

  it("答えが 5 秒来なければ、打ち切る", async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
    putHeld(1000);
    render(<HeldSweep />);
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());

    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(false);

    timer.abort();

    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(true);
  });

  // ----- 保存の仕組みを使えないとき -----
  it("保存の仕組みを使えなければ、何も尋ねない", async () => {
    putHeld(1000);
    vi.stubGlobal("sessionStorage", undefined);
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("使えません", "SecurityError");
      },
    });

    render(<HeldSweep />);
    await act(async () => undefined);

    expect(sweepHeld).not.toHaveBeenCalled();
  });

  it("並べた後に読めなくなった控えは、尋ねない", async () => {
    putHeld(1000);
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null);

    render(<HeldSweep />);
    await vi.dynamicImportSettled();
    await act(async () => undefined);

    expect(sweepHeld).not.toHaveBeenCalled();
  });

  it("1 件だけ読めなくても、読めた控えは尋ねて消す", async () => {
    const unreadable = putHeld(1000);
    const readable = putHeld(2000);
    const { getItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === unreadable) throw new DOMException("使えません", "SecurityError");

      return getItem.call(this, key);
    });
    sweepHeld.mockImplementation((times) => Promise.resolve(times.map(() => true)));

    render(<HeldSweep />);

    await waitFor(() => expect(Object.keys(sessionStorage)).toEqual([unreadable]));
    expect(sweepHeld).toHaveBeenCalledOnce();
    expect(sweepHeld.mock.calls[0]?.[0]).toEqual([2000]);
    expect(Object.keys(sessionStorage)).not.toContain(readable);
  });

  // ----- 必要な部品を読み込むとき -----
  it("控えが無ければ、部品を読み込まない", async () => {
    const load = vi.fn();
    sessionStorage.setItem("other", "{");
    const { HeldSweep: Sweep } = await reloadSweep(load);

    render(<Sweep />);
    await act(async () => undefined);
    await vi.dynamicImportSettled();

    expect(load).not.toHaveBeenCalled();
  });

  it("部品を読み込めなければ控えを残し、次の画面でもう一度試す", async () => {
    const load = vi.fn().mockImplementationOnce(() => {
      throw new Error("読み込めません");
    });
    const key = putHeld(1000);
    sweepHeld.mockResolvedValue([true]);
    const { HeldSweep: Sweep } = await reloadSweep(load);
    const { rerender } = render(<Sweep />);
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    await vi.dynamicImportSettled();
    expect(sessionStorage.getItem(key)).not.toBeNull();

    usePathname.mockReturnValue("/next");
    rerender(<Sweep />);

    await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("subscribeSwept", () => {
  // ----- 正常系 -----
  it("消した控えの保存キーを、聞いているすべての相手へ知らせ、やめた相手には知らせない", async () => {
    const [first, second, stopped] = [vi.fn(), vi.fn(), vi.fn()];
    onTestFinished(subscribeSwept(first));
    onTestFinished(subscribeSwept(second));
    subscribeSwept(stopped)();
    const key = putHeld(1000);
    sweepHeld.mockResolvedValue([true]);

    render(<HeldSweep />);

    await waitFor(() => expect(first.mock.calls).toEqual([[key]]));
    expect(second.mock.calls).toEqual([[key]]);
    expect(stopped).not.toHaveBeenCalled();
  });

  // ----- 異常系 -----
  it("消せなかった控えは、知らせない", async () => {
    const listener = vi.fn();
    onTestFinished(subscribeSwept(listener));
    const answer = Promise.withResolvers<boolean[]>();
    const key = putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("使えません", "SecurityError");
    });
    render(<HeldSweep />);
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());

    await act(async () => answer.resolve([true]));

    expect(sessionStorage.getItem(key)).not.toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });
});
