// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { findHeldSeat, getInquiryHistory, notFound } = vi.hoisted(() => ({
  findHeldSeat: vi.fn(),
  getInquiryHistory: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/adapters/server/api/inquiries", () => ({ getInquiryHistory }));
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ findHeldSeat }));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("./view", () => ({
  AdminInquiryDetailView: ({
    history,
    inquiryId,
    seat,
  }: {
    history: { messages: readonly { id: string }[] };
    inquiryId: string;
    seat: { heldKey: string };
  }) => (
    <p>
      {inquiryId}:{history.messages.map((message) => message.id).join(",")}:{seat.heldKey}
    </p>
  ),
}));

import { createAppError, findAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { succeededActionState } from "@/model/action-state";

import { ADMIN_INQUIRY_HISTORY, ADMIN_INQUIRY_ID } from "../inquiries.fixture";
import { AdminInquiryDetailPageContent } from "./page-content";

beforeEach(() => {
  vi.clearAllMocks();
  getInquiryHistory.mockResolvedValue(ADMIN_INQUIRY_HISTORY);
  findHeldSeat.mockResolvedValue({ person: "p", heldKey: "held-key" });
});

describe("AdminInquiryDetailPageContent", () => {
  it("動的セグメントが指す問い合わせを、読み始めの位置から取る", async () => {
    render(
      await AdminInquiryDetailPageContent({
        from: 51,
        inquiryId: ADMIN_INQUIRY_ID,
        replyAction: async () => succeededActionState<void, "body">(undefined),
      }),
    );

    expect(getInquiryHistory).toHaveBeenCalledWith(ADMIN_INQUIRY_ID, 51);
    expect(screen.getByText(ADMIN_INQUIRY_ID, { exact: false })).toBeVisible();
  });

  it("取った正本と、回答を預ける場所を画面へ渡す", async () => {
    render(
      await AdminInquiryDetailPageContent({
        from: 51,
        inquiryId: ADMIN_INQUIRY_ID,
        replyAction: async () => succeededActionState<void, "body">(undefined),
      }),
    );

    const ids = ADMIN_INQUIRY_HISTORY.messages.map((message) => message.id).join(",");

    expect(screen.getByText(`${ADMIN_INQUIRY_ID}:${ids}:held-key`)).toBeVisible();
    expect(findHeldSeat).toHaveBeenCalledWith("inquiry-reply", ADMIN_INQUIRY_ID);
  });

  it("見つからない問い合わせは not-found の境界へ渡す", async () => {
    getInquiryHistory.mockRejectedValue(createAppError(ErrorKind.NOT_FOUND));

    await expect(
      AdminInquiryDetailPageContent({
        from: 51,
        inquiryId: ADMIN_INQUIRY_ID,
        replyAction: async () => succeededActionState<void, "body">(undefined),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });

  it("見つからない以外の失敗は分類のまま投げ直す", async () => {
    getInquiryHistory.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    await expect(
      AdminInquiryDetailPageContent({
        from: 51,
        inquiryId: ADMIN_INQUIRY_ID,
        replyAction: async () => succeededActionState<void, "body">(undefined),
      }),
    ).rejects.toSatisfy((error: unknown) => findAppError(error)?.kind === ErrorKind.UNAVAILABLE);
    expect(notFound).not.toHaveBeenCalled();
  });
});
