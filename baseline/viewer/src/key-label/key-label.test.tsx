// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { KeyLabel } from "./key-label";

describe("KeyLabel", () => {
  it("操作の名前に、使えるキーを添える", () => {
    render(
      <button type="button">
        <KeyLabel label="変更前" shortcut="←" />
      </button>,
    );

    expect(screen.getByRole("button")).toHaveAccessibleName("変更前（←）");
  });
});
