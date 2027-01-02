// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { AdminCampaignCreateBreadcrumbContent } = vi.hoisted(() => ({
  AdminCampaignCreateBreadcrumbContent: vi.fn((_props: object) => <p>階層</p>),
}));

vi.mock("@/features/admin/campaigns/new/breadcrumb-content", () => ({
  AdminCampaignCreateBreadcrumbContent,
}));
// 区画は、要求の cookie を読む。
vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ viewedAs, children }: PersonalAreaProps) => (
    <div data-testid={`personal-${viewedAs}`}>{children}</div>
  ),
}));

import type { PersonalAreaProps } from "@/app/personal-area";

import AdminCampaignNewBreadcrumb from "./page";

describe("AdminCampaignNewBreadcrumb", () => {
  it("キャンペーンを定義する画面の階層を、管理者の中身として囲んで出す", async () => {
    await act(async () => {
      render(<AdminCampaignNewBreadcrumb />);
    });

    expect(within(screen.getByTestId("personal-admin")).getByText("階層")).toBeVisible();
    expect(AdminCampaignCreateBreadcrumbContent.mock.calls[0]?.[0]).toEqual({});
  });
});
