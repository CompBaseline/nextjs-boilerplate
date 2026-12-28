// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { useBoundaryRetry } from "./use-boundary-retry";

describe("useBoundaryRetry", () => {
  it("サーバーから取り直してから、境界を描き直す", () => {
    const reset = vi.fn();
    const { result } = renderHook(() => useBoundaryRetry(reset));

    expect(refresh).not.toHaveBeenCalled();

    act(() => result.current());

    expect(refresh).toHaveBeenCalledOnce();
    expect(reset).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledBefore(reset);
  });
});
