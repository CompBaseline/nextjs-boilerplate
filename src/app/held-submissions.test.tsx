// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import { useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useHeldSubmission } from "@/components/use-held-submission";
import { succeededActionState } from "@/model/action-state";
import { createHeldValue } from "@/model/held-submission/held-value";

const { openHeld, sealHeld, sweepHeld, usePathname } = vi.hoisted(() => ({
  openHeld: vi.fn(),
  sealHeld: vi.fn(),
  sweepHeld: vi.fn<(times: readonly number[], signal: AbortSignal) => Promise<boolean[]>>(),
  usePathname: vi.fn(() => "/"),
}));

vi.mock("@/adapters/client/http/held-submission", () => ({ openHeld, sealHeld, sweepHeld }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname,
}));
vi.mock("@/model/held-submission/operations", () => ({
  heldOperationRule: () => ({ sender: "member", hasTarget: false }),
}));

import { HeldSubmissions } from "./held-submissions";

const keyOf = (index: number) => `held-submission:${String(index).padStart(22, "p")}:plain`;

/** 封をした時刻が `at` の控えを置き、その保存キーを返す。 */
function putHeld(at: number): string {
  const key = keyOf(at);
  sessionStorage.setItem(key, JSON.stringify(createHeldValue(at, `sealed-${at}`)));

  return key;
}

const deliver = vi.fn(() => Promise.resolve(succeededActionState(undefined)));

/** 送信を預ける画面の代わり。 */
function Screen({ index }: { readonly index: number }) {
  const { isUnverifiable, send } = useHeldSubmission<void>({
    operation: "plain",
    seat: { person: String(index).padStart(22, "p"), heldKey: keyOf(index) },
    conflict: "in-progress",
    deliver,
  });

  const press = useCallback(() => void send([["body", "本文"]]), [send]);

  return (
    <button onClick={press} type="button">
      {isUnverifiable ? "確かめられない" : "送れる"}
    </button>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  usePathname.mockReturnValue("/");
  openHeld.mockResolvedValue({ kind: "withheld" });
  sweepHeld.mockImplementation((times) => Promise.resolve(times.map(() => false)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HeldSubmissions", () => {
  // ----- 送信を預けるとき -----
  it("配下の画面の控えを、このタブに置いてから送る", async () => {
    const value = createHeldValue(0, "sealed-new");
    const stored: (string | null)[] = [];
    sealHeld.mockResolvedValue({ key: keyOf(1), value });
    deliver.mockImplementationOnce(() => {
      stored.push(sessionStorage.getItem(keyOf(1)));

      return Promise.resolve(succeededActionState(undefined));
    });
    render(<Screen index={1} />, { wrapper: HeldSubmissions });

    await act(async () => screen.getByRole("button").click());
    await waitFor(() => expect(deliver).toHaveBeenCalledOnce());

    expect(stored).toEqual([JSON.stringify(value)]);
    await waitFor(() => expect(sessionStorage.length).toBe(0));
  });

  // ----- 期限を過ぎた控えがあるとき -----
  it("消してよいと言われた控えだけを消す", async () => {
    const old = putHeld(1000);
    const recent = putHeld(2000);
    sweepHeld.mockImplementation((times) => Promise.resolve(times.map((at) => at === 1000)));

    render(<p>画面</p>, { wrapper: HeldSubmissions });

    await waitFor(() => expect(sessionStorage.getItem(old)).toBeNull());
    expect(sessionStorage.getItem(recent)).not.toBeNull();
  });

  it("壊れた控えは尋ねずに消し、ほかの用途の値には触れない", async () => {
    sessionStorage.setItem(keyOf(1), "{");
    sessionStorage.setItem("other", "{");

    render(<p>画面</p>, { wrapper: HeldSubmissions });

    await waitFor(() => expect(sessionStorage.getItem(keyOf(1))).toBeNull());
    expect(sessionStorage.getItem("other")).toBe("{");
    expect(sweepHeld).not.toHaveBeenCalled();
  });

  it("控えを消したら、その控えを見ていた画面を、送れる状態へ戻す", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(<Screen index={1000} />, { wrapper: HeldSubmissions });
    expect(await screen.findByRole("button", { name: "確かめられない" })).toBeVisible();

    await act(async () => answer.resolve([true]));

    expect(await screen.findByRole("button", { name: "送れる" })).toBeVisible();
  });

  it("答えを待つあいだに替わった控えは、消さない", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    const key = putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(<p>画面</p>, { wrapper: HeldSubmissions });
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());
    const next = JSON.stringify(createHeldValue(3000, "sealed-next"));
    sessionStorage.setItem(key, next);

    await act(async () => answer.resolve([true]));

    expect(sessionStorage.getItem(key)).toBe(next);
  });

  it("50 件ずつ尋ね、途中で失敗したら、答えの来た分だけを消して、そこでやめる", async () => {
    for (let at = 1; at <= 101; at += 1) putHeld(at);
    sweepHeld
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => true)))
      .mockRejectedValueOnce(new Error("届きません"));

    render(<p>画面</p>, { wrapper: HeldSubmissions });

    await waitFor(() => expect(sweepHeld).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(sweepHeld).toHaveBeenCalledTimes(2);
    expect(sessionStorage.length).toBe(51);
  });

  it("51 件目からの答えでも、消してよいと言われた控えを消す", async () => {
    for (let at = 1; at <= 51; at += 1) putHeld(at);
    sweepHeld
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => false)))
      .mockImplementationOnce((times) => Promise.resolve(times.map(() => true)));

    render(<p>画面</p>, { wrapper: HeldSubmissions });

    await waitFor(() => expect(sessionStorage.length).toBe(50));
    const [first = [], second = []] = sweepHeld.mock.calls.map(([times]) => times);
    expect(second).toHaveLength(1);
    expect(Object.keys(sessionStorage).sort()).toEqual(first.map(keyOf).sort());
  });

  it("同じ控えを見ている画面が 2 つあれば、どちらも送れる状態へ戻す", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(
      <>
        <Screen index={1000} />
        <Screen index={1000} />
      </>,
      { wrapper: HeldSubmissions },
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "確かめられない" })).toHaveLength(2),
    );

    await act(async () => answer.resolve([true]));

    expect(await screen.findAllByRole("button", { name: "送れる" })).toHaveLength(2);
  });

  // ----- 画面を移ったとき -----
  it("別の画面へ移るたびに、尋ね直す", async () => {
    putHeld(1000);
    const { rerender } = render(<p>画面</p>, { wrapper: HeldSubmissions });
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());

    usePathname.mockReturnValue("/next");
    rerender(<p>次の画面</p>);

    await waitFor(() => expect(sweepHeld).toHaveBeenCalledTimes(2));
    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(true);
    expect(sweepHeld.mock.calls[1]?.[1].aborted).toBe(false);
  });

  it("答えが 5 秒来なければ、打ち切る", async () => {
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
    putHeld(1000);
    render(<p>画面</p>, { wrapper: HeldSubmissions });
    await waitFor(() => expect(sweepHeld).toHaveBeenCalledOnce());

    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(false);

    timer.abort();

    expect(sweepHeld.mock.calls[0]?.[1].aborted).toBe(true);
  });

  // ----- 保存の仕組みを使えないとき -----
  it("保存の仕組みを使えなくても、画面を出し、何も尋ねない", async () => {
    putHeld(1000);
    vi.stubGlobal("sessionStorage", undefined);
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get: () => {
        throw new DOMException("使えません", "SecurityError");
      },
    });

    render(<p>画面</p>, { wrapper: HeldSubmissions });
    await act(async () => undefined);

    expect(screen.getByText("画面")).toBeVisible();
    expect(sweepHeld).not.toHaveBeenCalled();
  });

  it("並べた後に読めなくなった控えは、尋ねない", async () => {
    putHeld(1000);
    vi.spyOn(Storage.prototype, "getItem").mockReturnValue(null);

    render(<p>画面</p>, { wrapper: HeldSubmissions });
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

    render(<p>画面</p>, { wrapper: HeldSubmissions });

    await waitFor(() => expect(Object.keys(sessionStorage)).toEqual([unreadable]));
    expect(sweepHeld).toHaveBeenCalledOnce();
    expect(sweepHeld.mock.calls[0]?.[0]).toEqual([2000]);
    expect(Object.keys(sessionStorage)).not.toContain(readable);
  });

  it("控えを消せなければ、その控えを見ていた画面を、そのままにする", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    const key = putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(<Screen index={1000} />, { wrapper: HeldSubmissions });
    expect(await screen.findByRole("button", { name: "確かめられない" })).toBeVisible();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("使えません", "SecurityError");
    });

    await act(async () => answer.resolve([true]));

    expect(sessionStorage.getItem(key)).not.toBeNull();
    expect(screen.getByRole("button", { name: "確かめられない" })).toBeVisible();
    expect(openHeld).toHaveBeenCalledOnce();
  });
});
