// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import AdminError from "./error";

function renderError(digest?: string) {
  const retry = vi.fn();

  render(<AdminError error={Object.assign(new Error("失敗"), { digest })} retry={retry} />);

  return { retry };
}

describe("AdminError", () => {
  it("取得に失敗したことを伝える", () => {
    renderError();

    expect(screen.getByText("この画面を表示できませんでした")).toBeInTheDocument();
  });

  it("生のエラー本文を出さない", () => {
    renderError();

    expect(screen.queryByText("失敗")).not.toBeInTheDocument();
  });

  it("リクエスト ID を渡す", () => {
    renderError("abc123");

    expect(screen.getByText(/abc123/)).toBeInTheDocument();
  });

  it("再試行で、framework の retry を呼ぶ", async () => {
    const { retry } = renderError();

    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("a11y 検査を通る", async () => {
    const { container } = render(<AdminError error={new Error("失敗")} retry={vi.fn()} />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
