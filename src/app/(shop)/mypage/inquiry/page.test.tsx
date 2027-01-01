// @vitest-environment jsdom

import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { InquiryThreadPageContent } = vi.hoisted(() => ({ InquiryThreadPageContent: vi.fn() }));

vi.mock("@/app/personal-area", () => ({
  PersonalArea: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/app/screen-viewer", () => ({
  ScreenViewer: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/app/held-submissions", () => ({
  HeldSubmissions: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@/features/account/registration-gate", () => ({
  requireRegisteredUser: async () => undefined,
}));
vi.mock("@/features/inquiry/thread/page-content", () => ({ InquiryThreadPageContent }));

import InquiryPage from "./page";

beforeEach(() => {
  InquiryThreadPageContent.mockReset().mockReturnValue(null);
});

describe("InquiryPage", () => {
  it.each([
    { scene: "URL に読めた位置があれば、そこ", search: { from: "51" }, from: 51 },
    { scene: "URL に位置が無ければ、最新の分だけ", search: {}, from: undefined },
    {
      scene: "URL に位置が 2 つあれば、最新の分だけ",
      search: { from: ["51", "52"] },
      from: undefined,
    },
  ])("$scene から読ませる", async ({ search, from }) => {
    await act(async () => {
      render(<InquiryPage searchParams={Promise.resolve(search)} />);
    });

    expect(InquiryThreadPageContent.mock.calls[0]?.[0]).toEqual({ from });
  });

  it("やり取りを待つ間の姿は、a11y 違反を持たない", async () => {
    let container = document.body;
    await act(async () => {
      ({ container } = render(<InquiryPage searchParams={new Promise(() => undefined)} />));
    });

    expect(container.querySelector('[data-slot="skeleton"]')).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });
});
