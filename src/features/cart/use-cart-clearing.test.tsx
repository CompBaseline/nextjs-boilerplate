// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { startTransition } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { failedActionState, succeededActionState } from "@/model/action-state";

const { clearCartAction } = vi.hoisted(() => ({ clearCartAction: vi.fn() }));

vi.mock("./actions", () => ({ clearCartAction }));

import type { CartActionState } from "./actions";
import { useCartClearing } from "./use-cart-clearing";

const NO_OPENER = { current: null };
const FAILED: CartActionState = failedActionState({ formError: "応答がありません。" });

beforeEach(() => {
  clearCartAction.mockReset();
});

/** 確認を開いて送り、答えを保留する。 */
async function openAndSend() {
  const { promise, resolve } = Promise.withResolvers<CartActionState>();
  onTestFinished(() => resolve(succeededActionState(undefined)));
  clearCartAction.mockReturnValueOnce(promise);
  const { result } = renderHook(() => useCartClearing(NO_OPENER), {
    wrapper: ScreenPersonBoundary,
  });

  act(() => result.current.open());
  await act(async () => startTransition(() => result.current.submit(new FormData())));

  return { result, answer: (state: CartActionState) => act(async () => resolve(state)) };
}

describe("useCartClearing", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    clearCartAction.mockResolvedValue(REFUSED_FOR_VIEWER);
    const { result } = renderHook(() => useCartClearing(NO_OPENER), { wrapper });

    await act(async () => startTransition(() => result.current.submit(new FormData())));

    expect(countRefusals()).toBe(1);
  });

  it("はじめは閉じていて、送っておらず、結果も無い", () => {
    const { result } = renderHook(() => useCartClearing(NO_OPENER));

    expect(result.current).toMatchObject({
      isOpen: false,
      pending: false,
      state: { status: "idle" },
    });
  });

  it("送っている間は、画面を離れるとき以外は閉じない", async () => {
    const { result } = await openAndSend();

    expect(result.current.pending).toBe(true);
    act(() => result.current.dialog.onOpenChange(false));
    expect(result.current.isOpen).toBe(true);

    act(() => result.current.dialog.onOpenChange(false, true));
    expect(result.current.isOpen).toBe(false);
  });

  it("成立したら閉じる", async () => {
    const { result, answer } = await openAndSend();

    await answer(succeededActionState(undefined));

    expect(result.current).toMatchObject({ isOpen: false, pending: false });
  });

  it("画面を離れた後に届いた失敗では開き直し、閉じると失敗を下げる", async () => {
    const { result, answer } = await openAndSend();
    act(() => result.current.dialog.onOpenChange(false, true));

    await answer(FAILED);

    expect(result.current.isOpen).toBe(true);
    expect(result.current.state).toMatchObject({ formError: "応答がありません。" });

    act(() => result.current.dialog.onOpenChange(false));

    expect(result.current.isOpen).toBe(false);
    expect(result.current.state).toEqual({ status: "idle" });
  });
});
