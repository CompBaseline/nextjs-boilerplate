// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { assignRef } from "./assign-ref";

describe("assignRef", () => {
  // ----- 正常系 -----
  it("関数の ref には要素を渡し、外れたときに null を渡す", () => {
    const ref = vi.fn();
    const element = document.createElement("div");

    const release = assignRef(ref, element);
    expect(ref).toHaveBeenCalledExactlyOnceWith(element);

    release();
    expect(ref).toHaveBeenCalledTimes(2);
    expect(ref).toHaveBeenLastCalledWith(null);
  });

  it("関数の ref が後始末の関数を返したら、外れたときにそれだけを呼ぶ", () => {
    const cleanup = vi.fn();
    const ref = vi.fn(() => cleanup);
    const element = document.createElement("div");

    const release = assignRef(ref, element);
    expect(cleanup).not.toHaveBeenCalled();

    release();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(ref).toHaveBeenCalledExactlyOnceWith(element);
  });

  it("object の ref には current へ要素を入れ、外れたときに null へ戻す", () => {
    const ref: { current: HTMLDivElement | null } = { current: null };
    const element = document.createElement("div");

    const release = assignRef(ref, element);
    expect(ref.current).toBe(element);

    release();
    expect(ref.current).toBeNull();
  });

  // ----- 異常系 -----
  it("ref が渡されなければ、付いたときも外れたときも例外を出さない", () => {
    const release = assignRef(undefined, document.createElement("div"));

    expect(release).not.toThrow();
  });
});
