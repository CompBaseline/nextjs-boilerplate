// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import AdminUserCouponNewNotFound from "./not-found";

describe("AdminUserCouponNewNotFound", () => {
  it("見つからなかったことを、画面の見出しの下の見出しで伝える", () => {
    render(<AdminUserCouponNewNotFound />);

    expect(screen.getByRole("heading", { level: 2, name: "対象が見つかりません。" })).toBeVisible();
  });

  it("ダッシュボードへ戻る導線を出す", () => {
    render(<AdminUserCouponNewNotFound />);

    expect(screen.getByRole("link", { name: "ダッシュボードへ戻る" })).toHaveAttribute(
      "href",
      "/admin",
    );
  });

  it("a11y 違反を持たない", async () => {
    const { container } = render(<AdminUserCouponNewNotFound />);

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
