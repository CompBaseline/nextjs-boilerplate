// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const {
  findHeldSeat,
  identifyRegistrant,
  OnboardingPageContent,
  RegistrationHeldCleanup,
  requireUnregisteredUser,
  verifyRegistrationSession,
} = vi.hoisted(() => ({
  findHeldSeat: vi.fn(),
  identifyRegistrant: vi.fn(),
  OnboardingPageContent: vi.fn(),
  RegistrationHeldCleanup: vi.fn(),
  requireUnregisteredUser: vi.fn(),
  verifyRegistrationSession: vi.fn(),
}));

vi.mock("@/adapters/server/auth/session", () => ({
  identifyRegistrant,
  readDrawnPair: async () => "a.b",
  verifyRegistrationSession,
}));
vi.mock("@/adapters/server/auth/viewer", () => ({ readViewer: vi.fn() }));
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ findHeldSeat }));
vi.mock("@/features/account/onboarding/ui/held-cleanup/held-cleanup", () => ({
  RegistrationHeldCleanup,
}));
vi.mock("@/features/account/registration-gate", () => ({ requireUnregisteredUser }));
vi.mock("@/features/account/onboarding/page-content", () => ({ OnboardingPageContent }));

import OnboardingPage from "./page";

const pending = { attempt: "current-attempt", returnUrl: "/account/settings" };

const SEAT = { person: "person-a", heldKey: "held-submission:person-a:register" };

beforeEach(() => {
  findHeldSeat.mockReset().mockResolvedValue(SEAT);
  identifyRegistrant.mockReset().mockResolvedValue({ kind: "unidentified" });
  RegistrationHeldCleanup.mockReset().mockReturnValue(null);
  OnboardingPageContent.mockReset().mockImplementation(() => <p>登録の入力</p>);
  verifyRegistrationSession.mockReset().mockResolvedValue(pending);
  requireUnregisteredUser.mockReset().mockResolvedValue("ready");
});

async function renderPage(searchParams: { returnUrl?: string; retry?: string } = {}) {
  let container = document.body;
  await act(async () => {
    ({ container } = render(<OnboardingPage searchParams={Promise.resolve(searchParams)} />));
  });
  return container;
}

describe("OnboardingPage", () => {
  it("登録が済んだ主体には、現在の試行を持つログイン継続の操作を出す", async () => {
    const container = await renderPage();

    expect(screen.getByRole("button", { name: "ログインを続ける" })).toBeVisible();
    expect(container.querySelector('input[name="attempt"]')).toHaveValue("current-attempt");
    expect(OnboardingPageContent).not.toHaveBeenCalled();
  });

  it.each([
    { status: "ready", name: "ログイン継続の操作" },
    { status: "unregistered", name: "登録の入力" },
  ])("$name は区画に入れ、見出しは外に残す", async ({ status }) => {
    requireUnregisteredUser.mockResolvedValue(status);
    const container = await renderPage();
    const region = container.querySelector('[data-slot="personal-content"]');

    expect(region).toHaveTextContent(/ログインを続ける|登録の入力/);
    expect(region?.querySelector("h1")).toBeNull();
  });

  it("登録が済んだ主体には、登録の控えを確かめて消す部品を置く", async () => {
    await renderPage();

    expect(findHeldSeat).toHaveBeenCalledWith("register");
    expect(RegistrationHeldCleanup.mock.calls[0]?.[0]).toEqual({ seat: SEAT });
  });

  it("登録できる主体には、現在の試行と復帰先を渡して登録の入力を出す", async () => {
    requireUnregisteredUser.mockResolvedValue("unregistered");
    await renderPage();

    expect(screen.getByText("登録の入力")).toBeVisible();
    expect(OnboardingPageContent.mock.calls[0]?.[0]).toEqual({
      attempt: "current-attempt",
      returnUrl: "/account/settings",
    });
    expect(screen.queryByRole("button", { name: "ログインを続ける" })).not.toBeInTheDocument();
    expect(RegistrationHeldCleanup).not.toHaveBeenCalled();
  });

  it.each([
    { scene: "試行が替わったら、前の入力を捨てる", next: "next-attempt", kept: "" },
    { scene: "同じ試行のままなら、入力を残す", next: "current-attempt", kept: "山田" },
  ])("描き直したとき、$scene", async ({ next, kept }) => {
    requireUnregisteredUser.mockResolvedValue("unregistered");
    OnboardingPageContent.mockImplementation(({ attempt }) => (
      <input aria-label="名字" data-attempt={attempt} />
    ));
    const { rerender } = await act(async () =>
      render(<OnboardingPage searchParams={Promise.resolve({})} />),
    );
    await userEvent.type(screen.getByRole("textbox"), "山田");

    verifyRegistrationSession.mockResolvedValue({ ...pending, attempt: next });
    await act(async () => rerender(<OnboardingPage searchParams={Promise.resolve({})} />));

    expect(screen.getByRole("textbox")).toHaveValue(kept);
    expect(screen.getByRole("textbox")).toHaveAttribute("data-attempt", next);
  });

  it.each([
    { retry: "1", shown: 1 },
    { retry: "0", shown: 0 },
    { retry: undefined, shown: 0 },
  ])("retry が $retry のとき、再試行の案内を $shown 件出す", async ({ retry, shown }) => {
    await renderPage({ retry });

    expect(screen.queryAllByText(/ログインを完了できませんでした/)).toHaveLength(shown);
  });

  it.each([
    { scene: "試行が復帰先を持つ", session: pending, returnUrl: "/other", to: "/account/settings" },
    { scene: "試行が無く URL にある", session: null, returnUrl: "/other", to: "/other" },
    { scene: "どちらにも無い", session: null, returnUrl: undefined, to: "/mypage" },
    {
      scene: "試行が無く URL が外部を指す",
      session: null,
      returnUrl: "https://evil.example.test",
      to: "/",
    },
  ])("$scene とき、$to を復帰先として登録の可否を確かめる", async ({ session, returnUrl, to }) => {
    verifyRegistrationSession.mockResolvedValue(session);
    await renderPage({ returnUrl });

    expect([...new Set(requireUnregisteredUser.mock.calls.flat())]).toEqual([to]);
  });

  it("登録の可否が分かるまで見出しと待機表示を出し、分かればログイン継続の操作に替える", async () => {
    let settle: (status: string) => void = () => undefined;
    requireUnregisteredUser.mockReturnValue(
      new Promise<string>((resolve) => {
        settle = resolve;
      }),
    );
    const container = await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "登録" })).toBeVisible();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ログインを続ける" })).not.toBeInTheDocument();

    await act(async () => settle("ready"));
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "ログインを続ける" })).toBeVisible();
  });

  it("a11y 違反を持たない", async () => {
    const container = await renderPage();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("登録用の session が無ければ、待機表示を消して見出しだけを残す", async () => {
    verifyRegistrationSession.mockResolvedValue(null);
    const container = await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "登録" })).toBeVisible();
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeInTheDocument();
    expect(screen.queryByText("登録の入力")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "ログインを続ける" })).not.toBeInTheDocument();
  });
});
