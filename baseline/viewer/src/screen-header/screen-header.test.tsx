// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ScreenHeader } from "./screen-header";

describe("ScreenHeader", () => {
  it.each([
    { state: "PR を開いていない", pullRequest: null, name: "PR を開く（Ctrl+F）" },
    { state: "PR を開いた", pullRequest: { number: 7, title: "題" }, name: "#7 題" },
  ])(
    "$state ときは「$name」のボタンを出し、押すと開く操作を呼ぶ",
    async ({ pullRequest, name }) => {
      const onSearch = vi.fn();
      const { container } = render(<ScreenHeader onSearch={onSearch} pullRequest={pullRequest} />);

      await userEvent.setup().click(screen.getByRole("button", { name }));

      expect(onSearch).toHaveBeenCalledOnce();
      expect((await axe(container)).violations).toEqual([]);
    },
  );
});
