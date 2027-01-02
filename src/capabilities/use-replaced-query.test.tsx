// @vitest-environment jsdom

import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReplacedQuery } from "./use-replaced-query";

beforeEach(() => {
  window.history.replaceState(null, "", "/thread?tab=all#end");
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("useReplacedQuery", () => {
  it("ほかの条件とハッシュを残し、履歴を増やさずに書く", () => {
    const entries = window.history.length;

    renderHook(() => useReplacedQuery("from", "51"));

    expect(window.location.pathname).toBe("/thread");
    expect(window.location.search).toBe("?tab=all&from=51");
    expect(window.location.hash).toBe("#end");
    expect(window.history).toHaveLength(entries);
  });

  it("値が無い間は書かず、決まってから書く", () => {
    const initialProps: { readonly value: string | null } = { value: null };
    const { rerender } = renderHook(({ value }) => useReplacedQuery("from", value), {
      initialProps,
    });
    expect(window.location.search).toBe("?tab=all");

    rerender({ value: "51" });

    expect(window.location.search).toBe("?tab=all&from=51");
  });

  it("同じ値が載っていれば書き直さない", () => {
    window.history.replaceState(null, "", "/thread?from=51");
    const replaced = vi.spyOn(window.history, "replaceState");

    renderHook(() => useReplacedQuery("from", "51"));

    expect(replaced).not.toHaveBeenCalled();
  });

  it("同じ名前が重なっていれば、1 つに書き直す", () => {
    window.history.replaceState(null, "", "/thread?from=51&from=101");

    renderHook(() => useReplacedQuery("from", "51"));

    expect(window.location.search).toBe("?from=51");
  });
});
