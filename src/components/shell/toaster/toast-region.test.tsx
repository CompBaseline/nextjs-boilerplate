// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ToastRegion } from "./toast-region";
import { DEFAULT_TOAST_HOTKEY, TOAST_POSITION, type Toast } from "./toaster.definition";

const TOASTS: Toast[] = [
  { id: "1", title: "保存しました" },
  { id: "2", title: "公開しました" },
];

/** 既定の hotkey・非展開で領域を描画する。 */
function renderRegion(toasts: Toast[] = TOASTS, expand = false) {
  const onDismiss = vi.fn();

  render(
    <ToastRegion
      expand={expand}
      hotkey={DEFAULT_TOAST_HOTKEY}
      label="通知"
      onDismiss={onDismiss}
      position={TOAST_POSITION.BOTTOM_RIGHT}
      toasts={toasts}
    />,
  );

  return onDismiss;
}

const focusOnMount = (element: HTMLInputElement | null) => element?.focus();

/** 領域へ入る前にいたボタンと並べて描き、通知の閉じる操作に focus を置いてから、window を背面に回す。 */
function leaveWindowOnToast() {
  const draw = (toasts: Toast[], outside?: ReactNode) => (
    <>
      <button type="button">元の操作</button>
      {outside}
      <ToastRegion
        expand={false}
        hotkey={DEFAULT_TOAST_HOTKEY}
        label="通知"
        onDismiss={vi.fn()}
        position={TOAST_POSITION.BOTTOM_RIGHT}
        toasts={toasts}
      />
    </>
  );
  const { rerender } = render(draw(TOASTS.slice(0, 1)));
  const close = screen.getByRole("button", { name: "通知を閉じる" });
  screen.getByRole("button", { name: "元の操作" }).focus();
  act(() => close.focus());
  // window が背面に回ると、focus は要素に残ったまま blur が届く。
  fireEvent.blur(close);

  return { dismiss: (outside?: ReactNode) => rerender(draw([], outside)) };
}

describe("ToastRegion", () => {
  it("名前を持つ region として通知を並べる", () => {
    renderRegion();

    const region = screen.getByRole("region", { name: "通知" });

    expect(region).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("hotkey を押すと領域へ焦点を移す", async () => {
    renderRegion();

    await userEvent.keyboard("{Alt>}t{/Alt}");

    expect(screen.getByRole("region", { name: "通知" })).toHaveFocus();
  });

  it("通知が無ければ項目を並べない", () => {
    renderRegion([]);

    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("修飾キーが一致しない打鍵では焦点を移さない", async () => {
    renderRegion();

    await userEvent.keyboard("t");

    expect(screen.getByRole("region", { name: "通知" })).not.toHaveFocus();
  });

  it("window が背面にある間に focus のある通知が消えたら、領域へ入る前の要素へ戻す", () => {
    const { dismiss } = leaveWindowOnToast();

    dismiss();

    expect(screen.getByRole("button", { name: "元の操作" })).toHaveFocus();
  });

  it("focus のある通知が消えるのと同時に、ほかの要素が focus を受けたら、動かさない", () => {
    const { dismiss } = leaveWindowOnToast();

    dismiss(<input aria-label="検索" ref={focusOnMount} />);

    expect(screen.getByRole("textbox", { name: "検索" })).toHaveFocus();
  });

  it("a11y 違反を持たない", async () => {
    renderRegion();

    expect(
      (await axe(document.body, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
