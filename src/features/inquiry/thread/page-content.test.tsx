// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getMyInquiryHistory, findHeldSeat } = vi.hoisted(() => ({
  getMyInquiryHistory: vi.fn(),
  findHeldSeat: vi.fn(),
}));

vi.mock("@/adapters/server/api/inquiries", () => ({ getMyInquiryHistory }));
vi.mock("@/adapters/server/held-submission/held-submission", () => ({ findHeldSeat }));
vi.mock("./view", () => ({
  InquiryThreadView: ({
    history,
    seat,
  }: {
    history: { streamCursor: number };
    seat: { heldKey: string };
  }) => (
    <p>
      開始位置 {history.streamCursor} 預け先 {seat.heldKey}
    </p>
  ),
}));

import { HISTORY } from "../inquiry.fixture";
import { InquiryThreadPageContent } from "./page-content";

beforeEach(() => {
  vi.clearAllMocks();
  getMyInquiryHistory.mockResolvedValue(HISTORY);
  findHeldSeat.mockResolvedValue({ person: "p", heldKey: "held-key" });
});

describe("InquiryThreadPageContent", () => {
  it("取得した履歴と、送信を預ける場所を画面へ渡す", async () => {
    render(await InquiryThreadPageContent({ from: undefined }));

    expect(screen.getByText("開始位置 4 預け先 held-key")).toBeVisible();
    expect(findHeldSeat).toHaveBeenCalledWith("inquiry-message");
  });

  it.each([undefined, 51])("読み始めの位置 %s を取得へ渡す", async (from) => {
    await InquiryThreadPageContent({ from });

    expect(getMyInquiryHistory).toHaveBeenCalledExactlyOnceWith(from);
  });
});
