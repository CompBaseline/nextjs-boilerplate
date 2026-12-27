// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { KeepSelectedOption } from "./keep-selected-option";

describe("KeepSelectedOption", () => {
  it("受け取った属性と中身を div に描き、form のリセットの後も中の選択を残す", async () => {
    render(
      <form aria-label="設定">
        <KeepSelectedOption data-testid="root">
          <select aria-label="形式" defaultValue="a">
            <option value="a">a</option>
            <option value="b">b</option>
          </select>
        </KeepSelectedOption>
      </form>,
    );
    const root = screen.getByTestId("root");
    const select = screen.getByLabelText("形式");

    await userEvent.selectOptions(select, "b");
    screen.getByRole<HTMLFormElement>("form", { name: "設定" }).reset();

    expect(root.tagName).toBe("DIV");
    expect(root).toContainElement(select);
    expect(select).toHaveValue("b");
  });
});
