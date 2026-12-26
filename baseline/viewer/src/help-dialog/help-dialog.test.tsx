// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { HelpDialog } from "./help-dialog";

describe("HelpDialog", () => {
  it("この画面で効くキーを、すべて並べる", async () => {
    render(<HelpDialog onOpenChange={vi.fn()} open={true} />);

    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "←",
      "→",
      "D",
      "↑",
      "↓",
      "F",
      "Shift矢印",
      "CtrlF",
      "H",
    ]);
    expect((await axe(document.body)).violations).toEqual([]);
  });

  it("Esc で閉じるよう伝える", async () => {
    const onOpenChange = vi.fn();
    render(<HelpDialog onOpenChange={onOpenChange} open={true} />);

    await userEvent.setup().keyboard("{Escape}");

    expect(onOpenChange.mock.calls).toEqual([[false]]);
  });
});
