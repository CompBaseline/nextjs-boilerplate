// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { useCartStore } from "@/stores/cart-store";

import { focusCart } from "../../focus-target";
import { CartHeaderToggle } from "./header-toggle";

beforeEach(() => {
  useCartStore.setState({ isOpen: false });
});

describe("CartHeaderToggle", () => {
  it("入っている点数を出す", () => {
    render(<CartHeaderToggle count={2} />);

    expect(screen.getByText("2")).toBeVisible();
    expect(screen.getByRole("button", { name: "カート 2 点を開く" })).toBeVisible();
  });

  it("カートの中に focus を戻す先が無いとき、この操作が受け取る", () => {
    render(<CartHeaderToggle count={2} />);

    focusCart("main");

    expect(screen.getByRole("button", { name: "カート 2 点を開く" })).toHaveFocus();
  });

  it("閉じているとき、開く操作として読める", () => {
    render(<CartHeaderToggle count={0} />);

    expect(screen.getByRole("button", { name: "カートを開く" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("開いているとき、閉じる操作として読める", () => {
    useCartStore.setState({ isOpen: true });

    render(<CartHeaderToggle count={0} />);

    expect(screen.getByRole("button", { name: "カートを閉じる" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("押すと開く要求を立て、閉じる操作として読めるようになる", async () => {
    const user = userEvent.setup();

    render(<CartHeaderToggle count={0} />);
    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("button", { name: "カートを閉じる" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("開いているときに押すと要求を下ろし、開く操作として読めるようになる", async () => {
    const user = userEvent.setup();

    useCartStore.setState({ isOpen: true });
    render(<CartHeaderToggle count={0} />);
    await user.click(screen.getByRole("button"));

    expect(screen.getByRole("button", { name: "カートを開く" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("既定では、dialog を開く操作とは伝えない", () => {
    render(<CartHeaderToggle count={2} />);

    expect(screen.getByRole("button")).not.toHaveAttribute("aria-haspopup");
  });

  it("本文へ被せて開くときは、dialog を開く操作だと伝える", () => {
    render(<CartHeaderToggle count={2} opensDialog={true} />);

    expect(screen.getByRole("button")).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<CartHeaderToggle count={2} />);

    expect((await axe(container)).violations).toEqual([]);
  });
});
