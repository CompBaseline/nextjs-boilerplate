// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

// 渡した `replace` は DOM に出ない。本物の Link を包み、受け取った値だけを属性に写す。
vi.mock("next/link", async (importOriginal) => {
  const { default: Link } = await importOriginal<typeof import("next/link")>();

  return {
    default: (props: ComponentProps<typeof Link>) => (
      <Link {...props} data-replace={props.replace === true} />
    ),
  };
});

import { AppShellMenu } from "./app-shell-menu";

const ITEMS = [
  { href: "/reports", label: "レポート" },
  { href: "/settings", label: "設定" },
];

describe("AppShellMenu", () => {
  it("開く操作だけを最初に見せる", () => {
    render(<AppShellMenu items={ITEMS} />);

    expect(screen.getByRole("button", { name: "メニューを開く" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "メニュー" })).toBeNull();
  });

  it("開くと渡した導線を並べる", async () => {
    render(<AppShellMenu items={ITEMS} />);

    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));

    expect(screen.getByRole("link", { name: "レポート" })).toHaveAttribute("href", "/reports");
    expect(screen.getByRole("link", { name: "設定" })).toHaveAttribute("href", "/settings");
  });

  it("メニューの中の導線は、開いたときに積んだ履歴を置き換えて移る", async () => {
    render(<AppShellMenu items={ITEMS} />);

    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));

    for (const { label } of ITEMS) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("data-replace", "true");
    }
  });

  it("導線を押しただけでは閉じない", async () => {
    render(<AppShellMenu items={ITEMS} />);
    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));

    await userEvent.click(screen.getByRole("link", { name: "レポート" }));

    expect(screen.getByRole("link", { name: "レポート" })).toBeVisible();
  });

  it("開いたメニューが a11y 自動検査に違反しない", async () => {
    const { baseElement } = render(<AppShellMenu items={ITEMS} />);
    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));
    await screen.findByRole("dialog", { name: "メニュー" });

    expect(
      (await axe(baseElement, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("導線が無くてもメニューを開ける", async () => {
    render(<AppShellMenu items={[]} />);

    await userEvent.click(screen.getByRole("button", { name: "メニューを開く" }));

    expect(screen.getByRole("navigation", { name: "メニュー" })).toBeInTheDocument();
  });
});
