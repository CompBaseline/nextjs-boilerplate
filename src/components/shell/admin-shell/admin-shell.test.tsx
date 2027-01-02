// @vitest-environment jsdom

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/reports" }));

// 渡した `replace` は DOM に出ない。本物の Link を包み、受け取った値だけを属性に写す。
vi.mock("next/link", async (importOriginal) => {
  const { default: Link } = await importOriginal<typeof import("next/link")>();

  return {
    default: (props: ComponentProps<typeof Link>) => (
      <Link {...props} data-replace={props.replace === true} />
    ),
  };
});

import { AdminShell } from "./admin-shell";
import { ADMIN_SHELL_MAIN_ID, type AdminShellNavGroup } from "./admin-shell.definition";

const NAV_GROUPS: readonly AdminShellNavGroup[] = [
  { label: "レポート", items: [{ href: "/admin/reports", label: "レポート一覧" }] },
];

function renderShell(props: Partial<Parameters<typeof AdminShell>[0]> = {}) {
  return render(
    <AdminShell
      consoleName="管理"
      homeHref="/admin/reports"
      navGroups={NAV_GROUPS}
      siteHref="/"
      siteName="サイト"
      {...props}
    >
      <p>本文</p>
    </AdminShell>,
  );
}

describe("AdminShell", () => {
  it("本文を main へ入れる", () => {
    renderShell();

    expect(screen.getByRole("main")).toHaveTextContent("本文");
  });

  it("skip link の飛び先を main に合わせる", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "本文へスキップ" })).toHaveAttribute(
      "href",
      `#${ADMIN_SHELL_MAIN_ID}`,
    );
  });

  it("サイト名と管理側の名称で別の場所を指す", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "サイト" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "管理" })).toHaveAttribute("href", "/admin/reports");
  });

  it("脇の一覧へ渡された導線を並べる", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "レポート一覧" })).toBeInTheDocument();
  });

  it("脇の一覧の導線は、履歴を積んで移る", () => {
    renderShell();

    expect(screen.getByRole("link", { name: "レポート一覧" })).toHaveAttribute(
      "data-replace",
      "false",
    );
  });

  it("狭い画面のメニューにも渡された導線を並べ、履歴を置き換えて移る", async () => {
    renderShell();

    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));

    const link = within(await screen.findByRole("dialog", { name: "メニュー" })).getByRole("link", {
      name: "レポート一覧",
    });

    expect(link).toHaveAttribute("href", "/admin/reports");
    expect(link).toHaveAttribute("data-replace", "true");
  });

  it("管理の系統を外枠で名乗る", () => {
    const { container } = renderShell();

    expect(container.firstElementChild).toHaveAttribute("data-surface", "admin");
  });

  it("header の右へ渡された要素を出す", () => {
    renderShell({ headerActions: <button type="button">ユーザー画面へ</button> });

    expect(screen.getByRole("button", { name: "ユーザー画面へ" })).toBeInTheDocument();
  });

  it("脇の一覧の下端へ渡された要素を出す", () => {
    renderShell({ navFooter: <p>ログイン中</p> });

    const nav = screen.getByRole("navigation", { name: "管理メニュー" });

    expect(nav.nextElementSibling).toHaveTextContent("ログイン中");
  });

  it("下端へ何も渡さなければその区画を作らない", () => {
    renderShell();

    const nav = screen.getByRole("navigation", { name: "管理メニュー" });

    expect(nav.nextElementSibling).toBeNull();
  });

  it("本文の先頭へ渡された階層を出す", () => {
    renderShell({ breadcrumb: <p>一覧 &gt; 新規作成</p> });

    expect(screen.getByText("一覧 > 新規作成")).toBeInTheDocument();
  });

  it("階層を持たない画面から要素だけ渡されても、区画を場所として残さない", () => {
    const { container } = renderShell({ breadcrumb: null });

    const region = container.querySelector('[data-slot="content-container"]');

    expect(region).toBeEmptyDOMElement();
    expect(region).toHaveClass("empty:hidden");
  });

  it("階層へ何も渡さなければその区画を作らない", () => {
    const { container } = renderShell();

    expect(container.querySelector('[data-slot="content-container"]')).toBeNull();
  });

  it("脇の一覧と header の中身を、別々に囲む。器と本文は囲まない", () => {
    const { container } = renderShell({
      enclose: (content) => <div data-testid="enclosed">{content}</div>,
    });
    const enclosed = screen.getAllByTestId("enclosed");

    expect(enclosed.map(({ parentElement }) => parentElement?.tagName)).toEqual([
      "ASIDE",
      "HEADER",
    ]);
    expect(container.querySelector("aside")?.children).toHaveLength(1);
    expect(container.querySelector("header")?.children).toHaveLength(1);
    expect(screen.getByText("本文").closest('[data-testid="enclosed"]')).toBeNull();
  });

  it("main へ class 名を渡せる", () => {
    renderShell({ className: "py-8" });

    expect(screen.getByRole("main")).toHaveClass("py-8");
  });

  // ----- 脇の一覧の開閉 -----
  it("既定では開いた状態で描く", () => {
    const { container } = renderShell();

    expect(container.firstElementChild).toHaveAttribute("data-nav-open", "true");
  });

  it("畳む操作で外枠の状態が変わる", async () => {
    const { container } = renderShell();

    await userEvent.click(screen.getByRole("button", { name: "メニューの開閉" }));

    expect(container.firstElementChild).toHaveAttribute("data-nav-open", "false");
  });

  it("畳んでも導線は器から消えない", async () => {
    renderShell();

    await userEvent.click(screen.getByRole("button", { name: "メニューの開閉" }));

    expect(screen.getByRole("link", { name: "レポート一覧" })).toBeInTheDocument();
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderShell();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
