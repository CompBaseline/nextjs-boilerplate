// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { closeShellMenus } from "@/components/shell/shell-menu";

// 渡した `replace` は DOM に出ない。本物の Link を包み、受け取った値だけを属性に写す。
vi.mock("next/link", async (importOriginal) => {
  const { default: Link } = await importOriginal<typeof import("next/link")>();

  return {
    default: (props: ComponentProps<typeof Link>) => (
      <Link {...props} data-replace={props.replace === true} />
    ),
  };
});

import type { AdminShellNavGroup } from "./admin-shell.definition";

import { AdminShellMenu } from "./admin-shell-menu";

const GROUPS: readonly AdminShellNavGroup[] = [
  { label: "レポート", items: [{ href: "/admin/reports", label: "レポート一覧" }] },
];

function renderMenu() {
  return render(<AdminShellMenu groups={GROUPS} />);
}

function trigger(): HTMLElement {
  return screen.getByRole("button", { name: "メニューを開く" });
}

describe("AdminShellMenu", () => {
  // ----- 閉じているとき -----
  it("開く操作だけを出す", () => {
    renderMenu();

    expect(screen.queryByRole("link", { name: "レポート一覧" })).not.toBeInTheDocument();
  });

  it("記号だけの操作に読める名前を与える", () => {
    renderMenu();

    expect(trigger()).toHaveAccessibleName("メニューを開く");
  });

  it("外から閉じると、渡された要素へフォーカスを移す", async () => {
    render(<h2 tabIndex={-1}>知らせ</h2>);
    const heading = screen.getByRole("heading", { name: "知らせ" });
    renderMenu();
    await userEvent.click(trigger());

    act(() => closeShellMenus(heading));

    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // ----- 開いたとき -----
  it("開いたメニューにレポート一覧のリンクを出す", async () => {
    renderMenu();

    await userEvent.click(trigger());

    expect(await screen.findByRole("link", { name: "レポート一覧" })).toBeInTheDocument();
  });

  it("メニューの中の導線は、開いたときに積んだ履歴を置き換えて移る", async () => {
    renderMenu();

    await userEvent.click(trigger());

    expect(await screen.findByRole("link", { name: "レポート一覧" })).toHaveAttribute(
      "data-replace",
      "true",
    );
  });

  it("何の overlay かを見出しで示す", async () => {
    renderMenu();

    await userEvent.click(trigger());

    expect(await screen.findByRole("dialog", { name: "メニュー" })).toBeInTheDocument();
  });

  it("a11y 検査を通る", async () => {
    const { container } = renderMenu();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("overlay を開いたときの a11y 検査を通る", async () => {
    const { container } = renderMenu();

    await userEvent.click(trigger());
    await screen.findByRole("dialog");

    expect(
      (await axe(container.ownerDocument.body, { rules: { "color-contrast": { enabled: false } } }))
        .violations,
    ).toEqual([]);
  });
});
