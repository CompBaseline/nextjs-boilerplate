// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { AdminProductStockBreadcrumbContent } = vi.hoisted(() => ({
  AdminProductStockBreadcrumbContent: vi.fn((_props: object) => <p>階層</p>),
}));

vi.mock("@/features/admin/products/stock/breadcrumb-content", () => ({
  AdminProductStockBreadcrumbContent,
}));
// 区画は、要求の cookie を読む。
vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ viewedAs, children }: PersonalAreaProps) => (
    <div data-testid={`personal-${viewedAs}`}>{children}</div>
  ),
}));

import type { PersonalAreaProps } from "@/app/personal-area";
import { toProductId } from "@/model/product/product";

import AdminProductStockBreadcrumb from "./page";

const ID = "0195f0c2-0000-7000-8000-000000000001";

describe("AdminProductStockBreadcrumb", () => {
  it("URL の id を解き、商品の階層へ渡し、管理者の中身として囲んで出す", async () => {
    await act(async () => {
      render(<AdminProductStockBreadcrumb params={Promise.resolve({ id: ID })} />);
    });

    expect(within(screen.getByTestId("personal-admin")).getByText("階層")).toBeVisible();
    expect(AdminProductStockBreadcrumbContent.mock.calls[0]?.[0]).toEqual({ id: toProductId(ID) });
  });
});
