// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { isComposing, type PageKey, usePageKeys } from "./page-keys";

function Page({ onPageKey }: { readonly onPageKey: (pressed: PageKey) => boolean }) {
  usePageKeys(onPageKey);

  return (
    <>
      <input aria-label="1 行の欄" />
      <textarea aria-label="複数行の欄" />
      <select aria-label="選ぶ欄" />
      <div>書ける面</div>
      <button type="button">押せる所</button>
      <div onKeyDown={(event) => event.preventDefault()} role="none">
        <button type="button">先に使う所</button>
      </div>
    </>
  );
}

describe("isComposing", () => {
  it.each([
    { event: { isComposing: true, keyCode: 13 }, composing: true },
    { event: { isComposing: false, keyCode: 229 }, composing: true },
    { event: { isComposing: false, keyCode: 13 }, composing: false },
  ])("$event なら、変換中は $composing", ({ event, composing }) => {
    expect(isComposing(event)).toBe(composing);
  });
});

describe("usePageKeys", () => {
  it("どこにも居ないときと、ボタンに居るときのキーを受け取る", async () => {
    const user = userEvent.setup();
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    await user.keyboard("{ArrowLeft}");
    screen.getByRole("button", { name: "押せる所" }).focus();
    await user.keyboard("D");

    expect(onPageKey.mock.calls).toEqual([
      [{ key: "ArrowLeft", repeated: false, shifted: false, withControl: false }],
      [{ key: "d", repeated: false, shifted: false, withControl: false }],
    ]);
  });

  it("押し続けていることを伝える", () => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    fireEvent.keyDown(document.body, { key: "d", repeat: true });

    expect(onPageKey).toHaveBeenCalledWith({
      key: "d",
      repeated: true,
      shifted: false,
      withControl: false,
    });
  });

  it("Shift と一緒に押したことを伝える", () => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    fireEvent.keyDown(document.body, { key: "ArrowLeft", shiftKey: true });

    expect(onPageKey).toHaveBeenCalledWith({
      key: "ArrowLeft",
      repeated: false,
      shifted: true,
      withControl: false,
    });
  });

  it("使ったキーだけ、ブラウザーの動きを止める", () => {
    render(<Page onPageKey={({ key }) => key === "ArrowDown"} />);

    expect(fireEvent.keyDown(document.body, { key: "ArrowDown" })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: "End" })).toBe(true);
  });

  it.each(["1 行の欄", "複数行の欄", "選ぶ欄"])("%s に居るあいだは受け取らない", (name) => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    fireEvent.keyDown(screen.getByLabelText(name), { key: "d" });

    expect(onPageKey).not.toHaveBeenCalled();
  });

  it("書ける面に居るあいだは受け取らない", () => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);
    const surface = screen.getByText("書ける面");
    Object.defineProperty(surface, "isContentEditable", { value: true });

    fireEvent.keyDown(surface, { key: "d" });

    expect(onPageKey).not.toHaveBeenCalled();
  });

  it.each(["metaKey", "altKey", "ctrlKey"])("%s と一緒に押したキーは受け取らない", (modifier) => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    fireEvent.keyDown(document.body, { key: "d", [modifier]: true });

    expect(onPageKey).not.toHaveBeenCalled();
  });

  it.each(["1 行の欄", "複数行の欄", "選ぶ欄"])("%s に居ても、Ctrl+F は受け取る", (name) => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    expect(fireEvent.keyDown(screen.getByLabelText(name), { key: "f", ctrlKey: true })).toBe(false);

    expect(onPageKey.mock.calls).toEqual([
      [{ key: "f", repeated: false, shifted: false, withControl: true }],
    ]);
  });

  it.each(["dialog", "alertdialog"])("%s を開いている間は受け取らない", (role) => {
    const onPageKey = vi.fn(() => true);
    render(
      <>
        <Page onPageKey={onPageKey} />
        <div role={role}>開いている面</div>
      </>,
    );

    fireEvent.keyDown(document.body, { key: "d" });
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });

    expect(onPageKey).not.toHaveBeenCalled();
  });

  it("変換中のキーと、ほかが先に使ったキーは受け取らない", () => {
    const onPageKey = vi.fn(() => true);
    render(<Page onPageKey={onPageKey} />);

    fireEvent.keyDown(document.body, { key: "d", isComposing: true });
    fireEvent.keyDown(screen.getByRole("button", { name: "先に使う所" }), { key: "d" });

    expect(onPageKey).not.toHaveBeenCalled();
  });

  it("画面を離れたら受け取らない", () => {
    const onPageKey = vi.fn(() => true);
    const { unmount } = render(<Page onPageKey={onPageKey} />);

    unmount();
    fireEvent.keyDown(document.body, { key: "d" });

    expect(onPageKey).not.toHaveBeenCalled();
  });
});
