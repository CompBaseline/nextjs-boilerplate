// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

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
