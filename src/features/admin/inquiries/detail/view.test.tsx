// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { formatDateTime } from "@/model/datetime";

vi.mock("./ui/conversation/conversation", () => ({
  AdminInquiryConversation: () => <p>やり取り</p>,
}));

import { succeededActionState } from "@/model/action-state";

import { ADMIN_INQUIRY_HISTORY, ADMIN_INQUIRY_ID } from "../inquiries.fixture";

const replyAction = async () => succeededActionState<void, "body">(undefined);

import { AdminInquiryDetailView } from "./view";

const SEAT = { person: "p".repeat(22), heldKey: "held-key" };

describe("AdminInquiryDetailView", () => {
  it("やり取りを画面の本体として出す", () => {
    render(
      <AdminInquiryDetailView
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByText("やり取り")).toBeVisible();
  });

  it("一覧と突き合わせられるよう、問い合わせの識別子を出す", () => {
    render(
      <AdminInquiryDetailView
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByText(ADMIN_INQUIRY_ID)).toBeVisible();
  });

  it("画面の名前を、見えない見出しとして置く", () => {
    render(
      <AdminInquiryDetailView
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "問い合わせの対応" })).toHaveClass(
      "sr-only",
    );
  });

  it("最初の 1 通を読んでいなくても、やり取りの始まりを出す", () => {
    const startedAt = new Date("2026-08-01T00:00:00.000Z");
    render(
      <AdminInquiryDetailView
        history={{ ...ADMIN_INQUIRY_HISTORY, startedAt }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByText("開始")).toBeVisible();
    expect(screen.getByText(formatDateTime(startedAt))).toBeVisible();
  });

  it("1 通も無ければ、始まりの代わりにその旨を出す", () => {
    render(
      <AdminInquiryDetailView
        history={{ ...ADMIN_INQUIRY_HISTORY, messages: [], startedAt: null }}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect(screen.getByText("まだやり取りがありません")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(
      <AdminInquiryDetailView
        history={ADMIN_INQUIRY_HISTORY}
        inquiryId={ADMIN_INQUIRY_ID}
        replyAction={replyAction}
        seat={SEAT}
      />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });
});
