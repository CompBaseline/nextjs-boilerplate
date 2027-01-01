// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ refresh: () => {} }),
}));

import { PersonalWatch } from "@/components/personal-content";
import type { DiscardReason } from "@/model/viewer";

import { SITE_NAME } from "../site";
import AuthLayout from "./layout";

function renderAfterDiscard(reason: DiscardReason) {
  return render(
    <PersonalWatch
      views={{ views: new Map(), reasons: new Set([reason]) }}
      watcher={{
        arrive: vi.fn(),
        leave: vi.fn(),
        isShown: () => true,
        reveal: () => true,
        isConfirmed: () => true,
        hear: vi.fn(),
      }}
    >
      <AuthLayout>
        <p>本文</p>
      </AuthLayout>
    </PersonalWatch>,
  );
}

describe("AuthLayout", () => {
  it("登録の試行が終わって中身を捨てたら、本文の中で伝える", () => {
    renderAfterDiscard("lapsed");

    expect(within(screen.getByRole("main")).getByRole("heading")).toHaveTextContent(
      "ログインの状態が変わりました。",
    );
  });

  it("外枠へ子要素を入れる", () => {
    render(
      <AuthLayout>
        <p>テスト用コンテンツ</p>
      </AuthLayout>,
    );

    expect(within(screen.getByRole("main")).getByText("テスト用コンテンツ")).toBeVisible();
  });

  it("出発点へ戻る経路を残す", () => {
    render(
      <AuthLayout>
        <p>本文</p>
      </AuthLayout>,
    );

    expect(within(screen.getByRole("banner")).getByText(SITE_NAME)).toBeVisible();
  });

  it("他の画面への導線を並べない", () => {
    render(
      <AuthLayout>
        <p>本文</p>
      </AuthLayout>,
    );

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(
      <AuthLayout>
        <p>本文</p>
      </AuthLayout>,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("本文の脇に何も置かない", () => {
    render(
      <AuthLayout>
        <p>本文</p>
      </AuthLayout>,
    );

    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });
});
