// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { verifySession, redirect } = vi.hoisted(() => ({
  verifySession: vi.fn(),
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock("@/adapters/server/auth/session", () => ({ verifySession }));
// 非同期の部品は、この描画の中では解けない。
vi.mock("../personal-area", () => ({
  PersonalArea: ({ viewedAs, children }: PersonalAreaProps) => (
    <div data-testid={`personal-${viewedAs}`}>{children}</div>
  ),
}));
vi.mock("next/navigation", () => ({
  redirect,
  usePathname: () => "/admin/products",
  // 器は書きかけのまま離れる操作を見張るため、遷移の口も要る。
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { PersonalWatch } from "@/components/personal-content";
import { useUnsavedChanges } from "@/features/admin/ui/unsaved-changes-guard/unsaved-changes-guard";
import { SESSION_ROLE, type Session } from "@/model/session";

import type { PersonalAreaProps } from "../personal-area";
import { SITE_NAME } from "../site";
import AdminLayout from "./layout";

function session(role: Session["role"]): Session {
  return { userId: "user-1", role, expiresAt: new Date("2026-01-01T00:00:00Z") };
}

/** 書きかけの入力があると申告する画面。 */
function EditingScreen() {
  useUnsavedChanges(true);

  return <p>編集中</p>;
}

/** ページを閉じる操作を起こし、離脱の確認が求められたかを返す。 */
function closesWithConfirmation(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);

  return event.defaultPrevented;
}

async function renderLayout() {
  return render(await AdminLayout({ breadcrumb: <p>現在地</p>, children: <p>本文</p> }));
}

beforeEach(() => {
  vi.clearAllMocks();
  verifySession.mockResolvedValue(session(SESSION_ROLE.admin));
});

describe("AdminLayout", () => {
  // ----- 管理の役割を持つとき -----
  it("管理の器へ子要素を入れる", async () => {
    await renderLayout();

    expect(screen.getByRole("main")).toHaveTextContent("本文");
  });

  it.each([
    { name: "ダッシュボード", href: "/admin" },
    { name: "期間別の集計", href: "/admin/analytics" },
    { name: "商品一覧管理", href: "/admin/products" },
    { name: "発送", href: "/admin/shipments" },
    { name: "利用者一覧", href: "/admin/users" },
    { name: "問い合わせ一覧", href: "/admin/inquiries" },
    { name: "キャンペーン一覧", href: "/admin/campaigns" },
    { name: "クーポン一括発行", href: "/admin/coupons/bulk-issue" },
  ])("$nameへの導線を並べる", async ({ name, href }) => {
    await renderLayout();

    expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
  });

  it("配下の画面が書きかけを申告している間だけ、離れる操作に確認を求める", async () => {
    const { unmount } = await renderLayout();
    expect(closesWithConfirmation()).toBe(false);
    unmount();

    render(await AdminLayout({ breadcrumb: null, children: <EditingScreen /> }));
    expect(closesWithConfirmation()).toBe(true);
  });

  it("利用者向け画面へ戻る導線を header へ渡す", async () => {
    await renderLayout();

    expect(screen.getByRole("link", { name: "ユーザー画面へ" })).toHaveAttribute(
      "href",
      "/products",
    );
  });

  it("サイト名からトップへ戻れる", async () => {
    await renderLayout();

    expect(screen.getByRole("link", { name: SITE_NAME })).toHaveAttribute("href", "/");
  });

  it("脇の一覧と header の中身を、管理者の中身として別々に囲み、本文と階層は囲まない", async () => {
    await renderLayout();
    const [nav, header, ...rest] = screen.getAllByTestId("personal-admin");

    expect(nav).toContainElement(screen.getByRole("link", { name: "商品一覧管理" }));
    expect(header).toContainElement(screen.getByRole("link", { name: "ユーザー画面へ" }));
    expect(rest).toEqual([]);
    expect(screen.getByText("本文").closest("[data-testid]")).toBeNull();
    expect(screen.getByText("現在地").closest("[data-testid]")).toBeNull();
  });

  it("管理者でなくなって中身を捨てたら、本文の中で伝え、本文は残す", async () => {
    const layout = await AdminLayout({ breadcrumb: null, children: <p>本文</p> });
    render(
      <PersonalWatch
        views={{ views: new Map(), reasons: new Set(["lapsed"]) }}
        watcher={{
          arrive: vi.fn(),
          leave: vi.fn(),
          isShown: () => true,
          reveal: () => true,
          isConfirmed: () => true,
          hear: vi.fn(),
        }}
      >
        {layout}
      </PersonalWatch>,
    );
    const main = within(screen.getByRole("main"));

    expect(main.getByRole("heading")).toHaveTextContent("ログインの状態が変わりました。");
    expect(main.getByText("本文")).toBeVisible();
  });

  it("送り返さない", async () => {
    await renderLayout();

    expect(redirect).not.toHaveBeenCalled();
  });

  // ----- 役割が足りないとき -----
  it("役割を持たない主体を送り返す", async () => {
    verifySession.mockResolvedValue(session(SESSION_ROLE.user));

    await expect(renderLayout()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("未認証を送り返す", async () => {
    verifySession.mockResolvedValue(null);

    await expect(renderLayout()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("並行の route から受け取った階層を器へ渡す", async () => {
    await renderLayout();

    expect(screen.getByText("現在地")).toBeInTheDocument();
  });

  it("前捌きの結果を当てにせず自分で確かめる", async () => {
    await renderLayout();

    expect(verifySession).toHaveBeenCalledTimes(1);
  });

  it("a11y 検査を通る", async () => {
    const { container } = render(
      await AdminLayout({ breadcrumb: <p>現在地</p>, children: <p>本文</p> }),
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
