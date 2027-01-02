// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { ViewerBoundary } from "@/components/viewer-boundary";
import { OTHER_PERSON, SCREEN_PERSON } from "@/model/viewer.fixture";

import { CartClearRequestProvider, useCartClearRequest } from "./clear-request";

describe("CartClearRequestProvider", () => {
  it("内側のどこからでも、同じ求めを読み書きできる", () => {
    const { result } = renderHook(() => [useCartClearRequest(), useCartClearRequest()] as const, {
      wrapper: CartClearRequestProvider,
    });

    act(() => result.current[0].request());
    expect(result.current[1].pending).toBe("own");

    act(() => result.current[1].settle());
    expect(result.current[0].pending).toBe("none");
  });
});

describe("useCartClearRequest", () => {
  it("はじめは求められていない", () => {
    const { result } = renderHook(useCartClearRequest, { wrapper: CartClearRequestProvider });

    expect(result.current.pending).toBe("none");
  });

  it("画面を開いた人が替わったら、残っていた求めをほかの人のものとして伝える", () => {
    let viewer: string = SCREEN_PERSON.reference;
    const { rerender, result } = renderHook(useCartClearRequest, {
      wrapper: ({ children }: { readonly children: ReactNode }) => (
        <CartClearRequestProvider>
          <ViewerBoundary viewer={viewer}>{children}</ViewerBoundary>
        </CartClearRequestProvider>
      ),
    });
    act(() => result.current.request());
    expect(result.current.pending).toBe("own");

    viewer = OTHER_PERSON.reference;
    rerender();

    expect(result.current.pending).toBe("others");
  });

  it("外枠の無い場所で求めても、何も起きない", () => {
    const { result } = renderHook(useCartClearRequest);

    act(() => result.current.request());

    expect(result.current.pending).toBe("none");
  });
});
