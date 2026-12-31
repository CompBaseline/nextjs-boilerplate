// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useViewerPair } from "@/capabilities/use-viewer-pair";
import { useHeldSubmission } from "@/components/use-held-submission";
import { succeededActionState } from "@/model/action-state";
import { createHeldValue } from "@/model/held-submission/held-value";
import { AUTH_TURN_COOKIE_NAME } from "@/model/viewer";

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
import { HeldSweep } from "./held-sweep";
import { ViewerWatch } from "./viewer-watch";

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

/** 前の送信が届いていたと知らせる数を、そのまま出す。 */
function Earlier({ index }: { readonly index: number }) {
  const { earlierCompletions } = useHeldSubmission<void>({
    operation: "plain",
    seat: { person: String(index).padStart(22, "p"), heldKey: keyOf(index) },
    conflict: "in-progress",
    deliver,
  });

  return <output>{earlierCompletions}</output>;
}

/** 送信を預ける部品へ渡る組を、そのまま出す。 */
function Pair() {
  return <output>{useViewerPair()}</output>;
}

/** 送信を預ける画面と、root layout が置く掃除の並び。 */
function Page({ children }: { readonly children: ReactNode }) {
  return (
    <>
      <HeldSweep />
      <HeldSubmissions>{children}</HeldSubmissions>
    </>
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
  vi.restoreAllMocks();
});

describe("HeldSubmissions", () => {
  it("窓を選んだときに、見張りが読んだ組を受け取る", async () => {
    render(
      <ViewerWatch>
        <Pair />
      </ViewerWatch>,
    );
    const before = screen.getByRole("status").textContent;

    vi.spyOn(document, "cookie", "get").mockReturnValue(`${AUTH_TURN_COOKIE_NAME}=next`);
    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(before).not.toContain("next");
    expect(screen.getByRole("status")).toHaveTextContent("next");
  });

  it("窓を選んだとき、組が替わっていれば、前の送信が届いていた知らせを消す。同じ組なら残す", async () => {
    putHeld(1000);
    openHeld.mockResolvedValueOnce({ kind: "settled" });
    render(
      <ViewerWatch>
        <HeldSubmissions>
          <Earlier index={1000} />
        </HeldSubmissions>
      </ViewerWatch>,
    );
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1"));

    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(screen.getByRole("status")).toHaveTextContent("1");

    vi.spyOn(document, "cookie", "get").mockReturnValue(`${AUTH_TURN_COOKIE_NAME}=next`);
    await act(async () => void window.dispatchEvent(new Event("focus")));

    expect(screen.getByRole("status")).toHaveTextContent("0");
  });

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
    await waitFor(() => expect(sessionStorage).toHaveLength(0));
  });

  // ----- 掃除が控えを消したとき -----
  it("控えを消したら、その控えを見ていた画面を、送れる状態へ戻す", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(<Screen index={1000} />, { wrapper: Page });
    expect(await screen.findByRole("button", { name: "確かめられない" })).toBeVisible();

    await act(async () => answer.resolve([true]));

    expect(await screen.findByRole("button", { name: "送れる" })).toBeVisible();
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
      { wrapper: Page },
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "確かめられない" })).toHaveLength(2),
    );

    await act(async () => answer.resolve([true]));

    expect(await screen.findAllByRole("button", { name: "送れる" })).toHaveLength(2);
  });

  it("画面を離れて開き直した後に掃除が控えを消しても、いまの画面を送れる状態へ戻す", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    const { rerender } = render(<Screen key="first" index={1000} />, { wrapper: Page });
    expect(await screen.findByRole("button", { name: "確かめられない" })).toBeVisible();
    rerender(<Screen key="second" index={1000} />);
    expect(await screen.findByRole("button", { name: "確かめられない" })).toBeVisible();

    await act(async () => answer.resolve([true]));

    expect(await screen.findByRole("button", { name: "送れる" })).toBeVisible();
  });

  it("控えを消せなければ、その控えを見ていた画面を、そのままにする", async () => {
    const answer = Promise.withResolvers<boolean[]>();
    const key = putHeld(1000);
    sweepHeld.mockReturnValue(answer.promise);
    render(<Screen index={1000} />, { wrapper: Page });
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
