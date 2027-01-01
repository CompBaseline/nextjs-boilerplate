// @vitest-environment jsdom

import { act, type RenderHookOptions, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hideableArea } from "./personal-layer.fixture";
import { useConfirmationDialog } from "./use-confirmation-dialog";

function buttonInDocument(): HTMLButtonElement {
  const button = document.createElement("button");

  document.body.append(button);

  return button;
}

function renderDialog(
  { pending = false }: { pending?: boolean } = {},
  rendering: RenderHookOptions<unknown> = {},
) {
  const fallback = buttonInDocument();
  const onDismiss = vi.fn();
  const onOpen = vi.fn();
  const { result } = renderHook(
    () => useConfirmationDialog({ onDismiss, onOpen, openerRef: { current: fallback }, pending }),
    rendering,
  );

  return { fallback, onDismiss, onOpen, result };
}

const focusEvent = () => new Event("focus", { cancelable: true });

afterEach(() => document.body.replaceChildren());

describe("useConfirmationDialog", () => {
  // ----- 開閉 -----
  it("開く合図は、開く操作へ渡す", () => {
    const { onDismiss, onOpen, result } = renderDialog();

    act(() => result.current.onOpenChange(true));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("開く操作を渡していなければ、開く合図では何も閉じない", () => {
    const onDismiss = vi.fn();
    const { result } = renderHook(() =>
      useConfirmationDialog({ onDismiss, openerRef: { current: null }, pending: false }),
    );

    act(() => result.current.onOpenChange(true));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it.each([
    { name: "送っていないときの閉じる操作", pending: false, isForced: false, calls: [[false]] },
    { name: "送信中の閉じる操作", pending: true, isForced: false, calls: [] },
    { name: "送信中に画面を離れた合図", pending: true, isForced: true, calls: [[true]] },
    { name: "送っていないときに画面を離れた合図", pending: false, isForced: true, calls: [[true]] },
  ])("$name で、閉じる処理が受け取るのは $calls", ({ calls, isForced, pending }) => {
    const { onDismiss, result } = renderDialog({ pending });

    act(() => result.current.onOpenChange(false, isForced));

    expect(onDismiss.mock.calls).toEqual(calls);
  });

  it("強制かを言わない閉じる操作は、強制ではないものとして扱う", () => {
    const { onDismiss, result } = renderDialog({ pending: true });

    act(() => result.current.onOpenChange(false));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  // ----- フォーカス -----
  it("失敗を出して開いたら、その知らせへ focus を移す", () => {
    const { result } = renderDialog();
    const failure = document.createElement("div");
    const event = focusEvent();

    failure.tabIndex = -1;
    document.body.append(failure);
    result.current.failureRef.current = failure;
    result.current.onOpenAutoFocus(event);

    expect(failure).toHaveFocus();
    expect(event.defaultPrevented).toBe(true);
  });

  it("失敗が無ければ、開いたときの focus を既定の動きに任せる", () => {
    const { result } = renderDialog();
    const event = focusEvent();

    result.current.onOpenAutoFocus(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it("開いた操作が残っていれば、閉じたときの focus を既定の動きに任せる", () => {
    const { fallback, result } = renderDialog();
    const event = focusEvent();

    buttonInDocument().focus();
    result.current.onOpenAutoFocus(focusEvent());
    result.current.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(false);
    expect(fallback).not.toHaveFocus();
  });

  it("開いた操作が消えていたら、渡された要素へ focus を移す", () => {
    const { fallback, result } = renderDialog();
    const opener = buttonInDocument();
    const event = focusEvent();

    opener.focus();
    result.current.onOpenAutoFocus(focusEvent());
    opener.remove();
    result.current.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(true);
    expect(fallback).toHaveFocus();
  });

  it("操作からでなく開いたときは、渡された要素へ focus を移す", () => {
    const { fallback, result } = renderDialog();

    result.current.onOpenAutoFocus(focusEvent());
    result.current.onCloseAutoFocus(focusEvent());

    expect(fallback).toHaveFocus();
  });

  it("見えているときに閉じたら、focus がほかに在っても、その場で渡された要素へ移す", () => {
    const { fallback, result } = renderDialog();
    result.current.onOpenAutoFocus(focusEvent());
    buttonInDocument().focus();

    result.current.onCloseAutoFocus(focusEvent());

    expect(fallback).toHaveFocus();
  });

  // ----- 中身が隠れている間 -----
  it("隠れている間に失敗を出して開いたら、見えた後に、その知らせへ focus を移す", () => {
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderDialog({}, { wrapper });
    const failure = document.createElement("div");
    failure.tabIndex = -1;
    document.body.append(failure);
    result.current.failureRef.current = failure;
    hide();
    result.current.onOpenAutoFocus(focusEvent());
    expect(document.body).toHaveFocus();

    show();

    expect(failure).toHaveFocus();
  });

  it("隠れている間に失敗を出して開いたら、隠れる前の要素へ focus が戻っても、知らせへ移す", () => {
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderDialog({}, { wrapper });
    const failure = document.createElement("div");
    failure.tabIndex = -1;
    document.body.append(failure);
    result.current.failureRef.current = failure;
    buttonInDocument().focus();
    hide();
    result.current.onOpenAutoFocus(focusEvent());

    show();

    expect(failure).toHaveFocus();
  });

  it("隠れている間に開いても、隠れる前に focus の在った要素が残っていれば、既定の動きに任せる", () => {
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderDialog({}, { wrapper });
    const event = focusEvent();
    buttonInDocument().focus();
    hide();
    result.current.onOpenAutoFocus(focusEvent());
    show();

    result.current.onCloseAutoFocus(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it("隠れている間に閉じ、開いた操作が消えていたら、見えた後に、渡された要素へ focus を移す", () => {
    const { hide, show, wrapper } = hideableArea();
    const { fallback, result } = renderDialog({}, { wrapper });
    const event = focusEvent();
    result.current.onOpenAutoFocus(focusEvent());
    hide();
    result.current.onCloseAutoFocus(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.body).toHaveFocus();

    show();

    expect(fallback).toHaveFocus();
  });

  it("隠れている間に閉じ、見えたときに focus がほかに在れば、奪わない", () => {
    const { hide, show, wrapper } = hideableArea();
    const { result } = renderDialog({}, { wrapper });
    const elsewhere = buttonInDocument();
    result.current.onOpenAutoFocus(focusEvent());
    hide();
    result.current.onCloseAutoFocus(focusEvent());
    elsewhere.focus();

    show();

    expect(elsewhere).toHaveFocus();
  });
});
