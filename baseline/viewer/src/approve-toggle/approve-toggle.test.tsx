// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ApproveToggle } from "./approve-toggle";

describe("ApproveToggle", () => {
  it.each([true, false])("承認済みかどうか（%s）を伝え、押すと切り替えを頼む", async (accepted) => {
    const onToggle = vi.fn();
    const { container } = render(
      <ApproveToggle accepted={accepted} disabled={false} onToggle={onToggle} />,
    );
    const button = screen.getByRole("button", { name: "承認（Enter）" });
    expect(button).toHaveAttribute("aria-pressed", String(accepted));

    await userEvent.setup().click(button);

    expect(onToggle).toHaveBeenCalledOnce();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("使えないときは、そう伝える", () => {
    render(<ApproveToggle accepted={false} disabled={true} onToggle={vi.fn()} />);

    expect(screen.getByRole("button", { name: "承認（Enter）" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
