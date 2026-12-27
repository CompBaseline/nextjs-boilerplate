// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ApproveToggle } from "./approve-toggle";

describe("ApproveToggle", () => {
  it.each([
    { accepted: true, name: "承認済み（Enter）" },
    { accepted: false, name: "承認（Enter）" },
  ])("状態を「$name」という名前だけで伝え、押すと切り替えを頼む", async ({ accepted, name }) => {
    const onToggle = vi.fn();
    const { container } = render(
      <ApproveToggle accepted={accepted} disabled={false} onToggle={onToggle} />,
    );
    const button = screen.getByRole("button", { name });
    expect(button).not.toHaveAttribute("aria-pressed");

    await userEvent.setup().click(button);

    expect(onToggle).toHaveBeenCalledOnce();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("使えないときは、そう伝え、押しても呼ばない", async () => {
    const onToggle = vi.fn();
    render(<ApproveToggle accepted={false} disabled={true} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "承認（Enter）" });

    await userEvent.setup().click(button);

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("Enter を押し続けて届いたものでは、押したことにしない", () => {
    const onToggle = vi.fn();
    render(<ApproveToggle accepted={false} disabled={false} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: "承認（Enter）" });

    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "Tab", repeat: true })).toBe(true);
    expect(onToggle).not.toHaveBeenCalled();
  });
});
