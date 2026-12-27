// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { KeepCheckedInput } from "./keep-checked-input";

describe("KeepCheckedInput", () => {
  it("受け取った属性で input を描き、form のリセットの後も入れた状態を残す", async () => {
    render(
      <form aria-label="設定">
        <KeepCheckedInput aria-label="通知" name="notice" type="checkbox" value="on" />
      </form>,
    );
    const input = screen.getByRole("checkbox", { name: "通知" });

    await userEvent.click(input);
    screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset();

    expect(input).toBeChecked();
    expect(input).toHaveAttribute("name", "notice");
    expect(input).toHaveAttribute("value", "on");
  });

  it("渡された ref に input の要素を入れ、外れるときに空へ戻す", () => {
    const object = createRef<HTMLInputElement>();
    const callback = vi.fn();
    const { rerender, unmount } = render(<KeepCheckedInput ref={object} type="radio" />);
    const input = screen.getByRole("radio");

    expect(object.current).toBe(input);

    rerender(<KeepCheckedInput ref={callback} type="radio" />);

    expect(object.current).toBeNull();
    expect(callback).toHaveBeenLastCalledWith(input);

    unmount();

    expect(callback).toHaveBeenLastCalledWith(null);
  });
});
