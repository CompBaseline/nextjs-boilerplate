// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import { Button, buttonVariants } from "./button";
import { BUTTON_SIZE, BUTTON_VARIANT } from "./button.definition";

describe("Button", () => {
  it("待っているあいだは、文言を場所ごと残したまま印を重ねる", () => {
    render(
      <Button pending={true} pendingLabel="送信しています">
        登録する
      </Button>,
    );

    const button = screen.getByRole("button");

    expect(button).toHaveTextContent("登録する");
    expect(button.querySelector('[data-slot="spinner"]')).toBeInTheDocument();
  });

  it("待っているあいだは押せず、待っていることを支援技術へ伝える", () => {
    render(
      <Button pending={true} pendingLabel="送信しています">
        登録する
      </Button>,
    );

    const button = screen.getByRole("button", { name: "送信しています" });

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("aria-busy", "true");
  });

  it("待ちに入っても、待ちが終わっても、押したボタンに focus が残る", async () => {
    const { rerender } = render(<Button>登録する</Button>);
    const button = screen.getByRole("button");

    await userEvent.click(button);
    rerender(<Button pending={true}>登録する</Button>);
    expect(button).toHaveFocus();
    expect(button).toBeEnabled();

    rerender(<Button>登録する</Button>);
    expect(button).toHaveFocus();
  });

  it.each([
    ["pending", { pending: true }],
    ["aria-disabled", { "aria-disabled": true }],
    ["文字列の aria-disabled", { "aria-disabled": "true" }],
    ["aria-disabled を偽にした pending", { pending: true, "aria-disabled": false }],
  ] as const)(
    "%s のあいだは、クリックでも Enter でも送信せず、onClick も呼ばない",
    async (_, props) => {
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
      const onClick = vi.fn();

      render(
        <form onSubmit={onSubmit}>
          <input aria-label="氏名" />
          <Button {...props} onClick={onClick} type="submit">
            登録する
          </Button>
        </form>,
      );
      expect(screen.getByRole("button")).toBeEnabled();
      await userEvent.click(screen.getByRole("button"));
      await userEvent.keyboard("{Enter} ");
      await userEvent.type(screen.getByLabelText("氏名"), "{Enter}");

      expect(onSubmit).not.toHaveBeenCalled();
      expect(onClick).not.toHaveBeenCalled();
    },
  );

  it("aria-disabled が偽の文字列なら押せる", async () => {
    const onClick = vi.fn();

    render(
      <Button aria-disabled="false" onClick={onClick}>
        登録する
      </Button>,
    );
    await userEvent.click(screen.getByRole("button"));

    expect(onClick).toHaveBeenCalledOnce();
  });

  it("待つ間に押し始めたキーを待ちの後に離しても受け付けず、次の押下は受け付ける", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <Button onClick={onClick} pending={true}>
        登録する
      </Button>,
    );

    screen.getByRole("button").focus();
    await user.keyboard("{ >}");
    rerender(<Button onClick={onClick}>登録する</Button>);
    await user.keyboard("{/ }");
    expect(onClick).not.toHaveBeenCalled();

    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("入力欄の Enter で送った後、待つ間に押し続けて応答の後に離しても、送信は 1 回のまま", () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const formOf = (pending: boolean) => (
      <form onSubmit={onSubmit}>
        <input aria-label="氏名" />
        <Button pending={pending} type="submit">
          登録する
        </Button>
      </form>
    );
    const { rerender } = render(formOf(false));
    const field = screen.getByLabelText<HTMLInputElement>("氏名");
    const button = screen.getByRole("button");

    act(() => field.focus());
    act(() => field.form?.requestSubmit());
    rerender(formOf(true));
    fireEvent.pointerDown(button);
    act(() => button.focus());
    vi.advanceTimersByTime(1000);
    rerender(formOf(true));
    rerender(formOf(false));
    vi.advanceTimersByTime(1000);
    fireEvent.pointerUp(button);
    fireEvent.click(button);

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("待つ間の名前を省くと、元の名前のまま待っていることを伝える", () => {
    render(<Button pending={true}>登録する</Button>);

    expect(screen.getByRole("button", { name: "登録する" })).toHaveAttribute("aria-busy", "true");
  });

  it("待つ間も、渡された ref の object に要素を渡し、外れたら空に戻す", () => {
    const ref = createRef<HTMLButtonElement>();
    const { unmount } = render(<Button pending={true} ref={ref} />);

    expect(ref.current).toBe(screen.getByRole("button"));

    unmount();
    expect(ref.current).toBeNull();
  });

  it("待つ間も、渡された ref の関数に要素を渡し、外れたら null を渡す", () => {
    const ref = vi.fn();
    const { unmount } = render(<Button pending={true} ref={ref} />);

    expect(ref).toHaveBeenLastCalledWith(screen.getByRole("button"));

    unmount();
    expect(ref).toHaveBeenLastCalledWith(null);
  });

  it("後始末を返す ref の関数には、null の代わりに後始末を呼ぶ", () => {
    const cleanup = vi.fn();
    const ref = vi.fn(() => cleanup);
    const { unmount } = render(<Button pending={true} ref={ref} />);

    unmount();

    expect(cleanup).toHaveBeenCalledOnce();
    expect(ref).toHaveBeenCalledOnce();
  });

  it("待っていなければ印を出さない", () => {
    render(<Button pending={false}>登録する</Button>);

    expect(screen.getByRole("button").querySelector('[data-slot="spinner"]')).toBeNull();
  });

  it("合成先へは待ちの見せ方を持ち込まない", () => {
    const { container } = render(
      <Button asChild={true} pending={true}>
        <span>進む</span>
      </Button>,
    );

    expect(screen.getByText("進む")).toBeInTheDocument();
    expect(container.querySelector('[data-slot="spinner"]')).toBeNull();
  });

  it("既定の操作ボタンを表示する", () => {
    render(<Button>保存する</Button>);

    expect(screen.getByRole("button", { name: "保存する" })).toBeVisible();
  });

  it("asChild で子要素にボタンの表現を付与する", () => {
    render(
      <Button asChild variant={BUTTON_VARIANT.OUTLINE}>
        <a href="https://github.com/">設定へ進む</a>
      </Button>,
    );

    expect(screen.getByRole("link", { name: "設定へ進む" })).toHaveAttribute(
      "href",
      "https://github.com/",
    );
  });

  it("disabled のときは操作を受け付けない", async () => {
    const onClick = vi.fn();

    render(
      <Button disabled onClick={onClick}>
        保存する
      </Button>,
    );
    await userEvent.click(screen.getByRole("button", { name: "保存する" }));

    expect(screen.getByRole("button", { name: "保存する" })).toBeDisabled();
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each([
    ["通常", {}],
    ["待ち", { pending: true, pendingLabel: "保存しています" }],
    ["aria-disabled", { "aria-disabled": true }],
  ])("%sの状態で a11y 自動検査に違反しない", async (_, props) => {
    const { container } = render(<Button {...props}>保存する</Button>);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});

describe("buttonVariants", () => {
  // ----- 正常系 -----
  it("既定の見た目の class を返す", () => {
    expect(buttonVariants()).toContain("inline-flex");
  });

  it("variant と size の指定を class へ反映する", () => {
    expect(buttonVariants({ variant: BUTTON_VARIANT.OUTLINE })).not.toBe(buttonVariants());
    expect(buttonVariants({ size: BUTTON_SIZE.SMALL })).not.toBe(buttonVariants());
  });
});
