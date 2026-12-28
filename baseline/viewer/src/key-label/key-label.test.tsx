// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { KeyLabel } from "./key-label";

describe("KeyLabel", () => {
  it("操作の名前に、使えるキーを添える", async () => {
    const { container } = render(
      <button type="button">
        <KeyLabel label="変更前" shortcut="←" />
      </button>,
    );

    expect(screen.getByRole("button")).toHaveAccessibleName("変更前（←）");
    expect((await axe(container)).violations).toEqual([]);
  });
});
