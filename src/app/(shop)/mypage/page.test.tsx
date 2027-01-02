// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ children }: PersonalAreaProps) => children,
}));
vi.mock("@/app/screen-viewer", () => ({ ScreenViewer: () => null }));
vi.mock("@/features/account/mypage/page-content", () => ({ MypagePageContent: () => null }));
vi.mock("@/features/account/registration-gate", () => ({
  requireRegisteredUser: () => new Promise(() => undefined),
}));
vi.mock("./mypage-logout", () => ({
  MypageLogout: () => <button type="button">ログアウトする</button>,
}));

import type { PersonalAreaProps } from "@/app/personal-area";

import MypagePage, { metadata } from "./page";

describe("MypagePage", () => {
  it("この画面の名前と説明を metadata に持ち、検索には載せない", () => {
    expect(metadata.title).toBe("マイページ");
    expect(metadata.description).toBe("登録情報と購入の集計を確認できます。");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("登録情報と購入の集計を待つ間も、見出しとログアウトの操作を出す", async () => {
    const { container } = render(<MypagePage />);

    expect(container.querySelector('[data-slot="skeleton"]')).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "マイページ" })).toBeVisible();
    expect(screen.getByRole("button", { name: "ログアウトする" })).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });
});
