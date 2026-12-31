// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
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

import { AppShellNavLink } from "./app-shell-nav-link";

describe("AppShellNavLink", () => {
  it("遷移先と表示名を対にして描く", () => {
    render(<AppShellNavLink item={{ href: "/reports", label: "レポート" }} />);

    expect(screen.getByRole("link", { name: "レポート" })).toHaveAttribute("href", "/reports");
  });

  it("指定しなければ、履歴を積んで移る", () => {
    render(<AppShellNavLink item={{ href: "/settings", label: "設定" }} />);

    expect(screen.getByRole("link", { name: "設定" })).toHaveAttribute("data-replace", "false");
  });

  it("履歴を積まない指定なら、同じ行き先へ履歴を置き換えて移る", () => {
    render(<AppShellNavLink item={{ href: "/settings", label: "設定" }} replace />);

    const link = screen.getByRole("link", { name: "設定" });

    expect(link).toHaveAttribute("href", "/settings");
    expect(link).toHaveAttribute("data-replace", "true");
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(
      <AppShellNavLink item={{ href: "/reports", label: "レポート" }} />,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
