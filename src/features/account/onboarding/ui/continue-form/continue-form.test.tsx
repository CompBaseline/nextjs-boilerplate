// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { RegistrationContinueForm } from "./continue-form";

describe("RegistrationContinueForm", () => {
  it("押したときに、受け取った試行だけをコールバックへ POST で送る", () => {
    render(<RegistrationContinueForm attempt="current-attempt" retry={false} />);

    const button = screen.getByRole("button", { name: "ログインを続ける" });
    const form = button.closest("form");
    if (form === null) throw new Error("ログインを続けるフォームがありません");
    expect(form).toHaveAttribute("method", "post");
    expect(form).toHaveAttribute("action", "/api/auth/callback");
    expect([...new FormData(form, button).entries()]).toEqual([["attempt", "current-attempt"]]);
  });

  it.each([false, true])("再試行が %s のとき、押すとフォームを 1 回送る", async (retry) => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((event: Event) => event.preventDefault());
    const { container } = render(
      <RegistrationContinueForm attempt="current-attempt" retry={retry} />,
    );
    container.addEventListener("submit", onSubmit);
    await user.click(screen.getByRole("button", { name: "ログインを続ける" }));

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("再試行のときだけ、完了できなかったことを案内する", () => {
    const { rerender } = render(<RegistrationContinueForm attempt="current-attempt" retry />);
    expect(screen.getByText(/ログインを完了できませんでした/)).toBeVisible();

    rerender(<RegistrationContinueForm attempt="current-attempt" retry={false} />);
    expect(screen.queryByText(/ログインを完了できませんでした/)).not.toBeInTheDocument();
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(<RegistrationContinueForm attempt="current-attempt" retry />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
