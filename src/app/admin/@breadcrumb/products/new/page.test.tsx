// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { AdminProductCreateBreadcrumbContent } = vi.hoisted(() => ({
  AdminProductCreateBreadcrumbContent: vi.fn((_props: object) => <p>階層</p>),
}));

vi.mock("@/features/admin/products/new/breadcrumb-content", () => ({
  AdminProductCreateBreadcrumbContent,
}));
// 区画は、要求の cookie を読む。
vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ viewedAs, children }: PersonalAreaProps) => (
    <div data-testid={`personal-${viewedAs}`}>{children}</div>
  ),
}));

import type { PersonalAreaProps } from "@/app/personal-area";

import AdminProductNewBreadcrumb from "./page";

describe("AdminProductNewBreadcrumb", () => {
  it("商品を作る画面の階層を、管理者の中身として囲んで出す", async () => {
    await act(async () => {
      render(<AdminProductNewBreadcrumb />);
    });

    expect(within(screen.getByTestId("personal-admin")).getByText("階層")).toBeVisible();
    expect(AdminProductCreateBreadcrumbContent.mock.calls[0]?.[0]).toEqual({});
  });
});
