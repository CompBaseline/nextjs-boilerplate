// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import type { PersonalAreaProps } from "@/app/personal-area";

import { MypageLogout } from "./mypage-logout";

const { browserAttemptContext, verifySession } = vi.hoisted(() => ({
  browserAttemptContext: vi.fn(),
  verifySession: vi.fn(),
}));

vi.mock("@/adapters/server/auth/session", () => ({ browserAttemptContext, verifySession }));
// 非同期の部品は、この描画の中では解けない。
vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ viewedAs, children }: PersonalAreaProps) => (
    <div data-testid={`personal-${viewedAs}`}>{children}</div>
  ),
}));

const SESSION = { userId: "test-user", role: "user", expiresAt: new Date("2026-01-01T00:00:00Z") };

beforeEach(() => {
  browserAttemptContext.mockReset().mockResolvedValue(null);
  verifySession.mockReset().mockResolvedValue(null);
});

describe("MypageLogout", () => {
  it("未認証のときはログアウト操作を表示しない", async () => {
    const { container } = render(await MypageLogout());

    expect(container).toBeEmptyDOMElement();
  });

  it("未認証で開いた後に認証済みになったら、操作を本人の中身として囲んで出す", async () => {
    const { rerender } = render(await MypageLogout());
    expect(screen.queryByTestId("personal-person")).not.toBeInTheDocument();

    verifySession.mockResolvedValue(SESSION);
    rerender(await MypageLogout());

    expect(
      within(screen.getByTestId("personal-person")).getByRole("button", { name: "ログアウトする" }),
    ).toBeVisible();
  });

  it("認証済みでフォームキーがないときも操作を表示する", async () => {
    verifySession.mockResolvedValue(SESSION);

    const { container } = render(await MypageLogout());

    expect(screen.getByRole("button", { name: "ログアウトする" })).toBeEnabled();
    expect(container.querySelector('input[name="formKey"]')).toBeNull();
    expect((await axe(container)).violations).toEqual([]);
  });

  it("所有ログインでは現在の試行から取得したキーをログアウトフォームに渡す", async () => {
    verifySession.mockResolvedValue(SESSION);
    browserAttemptContext.mockResolvedValue({ formKey: "current-form-key" });

    render(await MypageLogout());

    const button = screen.getByRole("button", { name: "ログアウトする" });
    expect(
      button.closest("form")?.querySelector('input[type="hidden"][name="formKey"]'),
    ).toHaveValue("current-form-key");
  });
});
