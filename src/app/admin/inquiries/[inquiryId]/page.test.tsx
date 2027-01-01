// @vitest-environment jsdom

import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { AdminInquiryDetailPageContent } = vi.hoisted(() => ({
  AdminInquiryDetailPageContent: vi.fn(),
}));

vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/app/screen-viewer", () => ({
  ScreenViewer: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/app/held-submissions", () => ({
  HeldSubmissions: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/features/admin/inquiries/detail/page-content", () => ({
  AdminInquiryDetailPageContent,
}));
vi.mock("../actions", () => ({ replyInquiryAction: vi.fn() }));

import { ADMIN_INQUIRY_ID } from "@/features/admin/inquiries/inquiries.fixture";

import AdminInquiryDetailPage from "./page";

beforeEach(() => {
  AdminInquiryDetailPageContent.mockReset().mockReturnValue(null);
});

describe("AdminInquiryDetailPage", () => {
  it.each([
    { scene: "URL に読めた位置があれば、そこ", search: { from: "51" }, from: 51 },
    { scene: "URL に位置が無ければ、最新の分だけ", search: {}, from: undefined },
  ])("開いている問い合わせを、$scene から読ませる", async ({ search, from }) => {
    await act(async () => {
      render(
        <AdminInquiryDetailPage
          params={Promise.resolve({ inquiryId: ADMIN_INQUIRY_ID })}
          searchParams={Promise.resolve(search)}
        />,
      );
    });

    expect(AdminInquiryDetailPageContent.mock.calls[0]?.[0]).toMatchObject({
      from,
      inquiryId: ADMIN_INQUIRY_ID,
    });
  });
});
