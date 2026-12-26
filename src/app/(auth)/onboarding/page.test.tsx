// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { verifyRegistrationSession, requireUnregisteredUser } = vi.hoisted(() => ({
  verifyRegistrationSession: vi.fn(),
  requireUnregisteredUser: vi.fn(),
}));

vi.mock("@/adapters/server/auth/session", () => ({ verifyRegistrationSession }));
vi.mock("@/features/account/registration-gate", () => ({ requireUnregisteredUser }));
vi.mock("@/features/account/onboarding/page-content", () => ({
  OnboardingPageContent: () => <p>登録の入力</p>,
}));

import OnboardingPage from "./page";

beforeEach(() => {
  verifyRegistrationSession.mockReset().mockResolvedValue({
    attempt: "current-attempt",
    returnUrl: "/account/settings",
  });
  requireUnregisteredUser.mockReset().mockResolvedValue("ready");
});

async function renderPage(searchParams: { returnUrl?: string; retry?: string } = {}) {
  await act(async () => {
    render(<OnboardingPage searchParams={Promise.resolve(searchParams)} />);
  });
}

describe("OnboardingPage", () => {
  it("登録が済んだ主体には、現在の試行だけを送るログイン継続のフォームを出す", async () => {
    await renderPage();

    const form = screen.getByRole("button", { name: "ログインを続ける" }).closest("form");
    if (form === null) throw new Error("ログインを続けるフォームがありません");
    expect(form).toHaveAttribute("method", "post");
    expect(form).toHaveAttribute("action", "/api/auth/callback");
    expect([...new FormData(form).entries()]).toEqual([["attempt", "current-attempt"]]);
  });

  it("登録できる主体には、ログイン継続ではなく登録の入力を出す", async () => {
    requireUnregisteredUser.mockResolvedValue("unregistered");
    await renderPage();

    expect(screen.getByText("登録の入力")).toBeVisible();
    expect(screen.queryByRole("button", { name: "ログインを続ける" })).not.toBeInTheDocument();
  });
});
