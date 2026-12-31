// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { AdminScreenError } from "./error-state";

const ERROR = {
  kind: "server",
  message: "失敗しました。",
  requestId: "2741564515",
  retryable: true,
} as const;

describe("AdminScreenError", () => {
  it("何に失敗したかを見出しで言い、受け取った文言とリクエスト ID を添える", () => {
    render(<AdminScreenError error={ERROR} onRetry={vi.fn()} />);

    expect(screen.getByText("この画面を表示できませんでした")).toBeVisible();
    expect(screen.getByText("失敗しました。")).toBeVisible();
    expect(screen.getByText("リクエスト ID: 2741564515")).toBeVisible();
  });

  it("再試行を呼び出し元へ渡す", async () => {
    const onRetry = vi.fn();

    render(<AdminScreenError error={ERROR} onRetry={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("取り直しを待つ間は、その旨を出して押せなくする", () => {
    render(<AdminScreenError error={ERROR} onRetry={vi.fn()} retryPending />);

    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(<AdminScreenError error={ERROR} onRetry={vi.fn()} />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
