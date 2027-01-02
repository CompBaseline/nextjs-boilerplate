// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { closeShellMenus, useShellMenu } from "./shell-menu";

/** フォーカスを受けられる要素を置く。 */
function target(): HTMLElement {
  return document.body.appendChild(document.createElement("button"));
}

/** 閉じ終えた合図を渡し、既定の戻し方を止めたかを返す。 */
function finishClosing(onCloseAutoFocus: (event: Event) => void): boolean {
  const event = new Event("closeAutoFocus", { cancelable: true });
  onCloseAutoFocus(event);

  return event.defaultPrevented;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("closeShellMenus", () => {
  it("開いているメニューだけを閉じる", () => {
    const opened = renderHook(useShellMenu);
    const closed = renderHook(useShellMenu);
    act(() => opened.result.current.onOpenChange(true));

    act(() => closeShellMenus(target()));

    expect([opened, closed].map(({ result }) => result.current.open)).toEqual([false, false]);
    expect(finishClosing(opened.result.current.onCloseAutoFocus)).toBe(true);
    expect(finishClosing(closed.result.current.onCloseAutoFocus)).toBe(false);
  });

  it("外れたメニューには知らせない", () => {
    const { result, unmount } = renderHook(useShellMenu);
    act(() => result.current.onOpenChange(true));
    unmount();
    closeShellMenus(target());

    expect(finishClosing(result.current.onCloseAutoFocus)).toBe(false);
  });
});

describe("useShellMenu", () => {
  it("自分で閉じたら、フォーカスの戻し方を変えない", () => {
    const { result } = renderHook(useShellMenu);
    act(() => result.current.onOpenChange(true));
    act(() => result.current.onOpenChange(false));

    expect(finishClosing(result.current.onCloseAutoFocus)).toBe(false);
  });

  it("外から閉じられたら、閉じ終えたときに、渡された要素へフォーカスを移す", () => {
    const next = target();
    const { result } = renderHook(useShellMenu);
    act(() => result.current.onOpenChange(true));
    act(() => closeShellMenus(next));

    expect(finishClosing(result.current.onCloseAutoFocus)).toBe(true);
    expect(document.activeElement).toBe(next);
  });

  it("渡された要素が無くなっていれば、フォーカスの戻し方を変えない", () => {
    const next = target();
    const { result } = renderHook(useShellMenu);
    act(() => result.current.onOpenChange(true));
    act(() => closeShellMenus(next));
    next.remove();

    expect(finishClosing(result.current.onCloseAutoFocus)).toBe(false);
  });

  it("もう一度開いて自分で閉じたら、前に渡された要素へは移さない", () => {
    const { result } = renderHook(useShellMenu);
    act(() => result.current.onOpenChange(true));
    act(() => closeShellMenus(target()));
    act(() => result.current.onOpenChange(true));
    act(() => result.current.onOpenChange(false));

    expect(finishClosing(result.current.onCloseAutoFocus)).toBe(false);
  });
});
