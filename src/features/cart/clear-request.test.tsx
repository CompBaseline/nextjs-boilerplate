// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CartClearRequestProvider, useCartClearRequest } from "./clear-request";

describe("CartClearRequestProvider", () => {
  it("内側のどこからでも、同じ求めを読み書きできる", () => {
    const { result } = renderHook(() => [useCartClearRequest(), useCartClearRequest()] as const, {
      wrapper: CartClearRequestProvider,
    });

    act(() => result.current[0].setRequested(true));
    expect(result.current[1].isRequested).toBe(true);

    act(() => result.current[1].setRequested(false));
    expect(result.current[0].isRequested).toBe(false);
  });
});

describe("useCartClearRequest", () => {
  it("はじめは求められていない", () => {
    const { result } = renderHook(useCartClearRequest, { wrapper: CartClearRequestProvider });

    expect(result.current.isRequested).toBe(false);
  });

  it("外枠の無い場所で求めても、何も起きない", () => {
    const { result } = renderHook(useCartClearRequest);

    act(() => result.current.setRequested(true));

    expect(result.current.isRequested).toBe(false);
  });
});
