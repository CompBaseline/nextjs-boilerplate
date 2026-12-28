// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { openedWith, sentView } from "@/components/recorded-submission.fixture";

const readView = vi.hoisted(() => vi.fn());
vi.mock("@/adapters/server/submission-record/submission-record", () => ({ readView }));
vi.mock("./issue-actions", () => ({ issueActionsFor: (id: string) => ({ id }) }));

import { COUPON_ISSUE } from "@/app/recorded-submission";

import AdminUserCouponNewLayout from "./layout";

const USER_ID = "0195f0c2-0000-7000-8000-000000000001";

async function renderLayout() {
  await act(async () => {
    render(
      <AdminUserCouponNewLayout params={Promise.resolve({ id: USER_ID })}>
        <p>画面の中身</p>
      </AdminUserCouponNewLayout>,
    );
  });
}

beforeEach(() => {
  readView.mockReset().mockResolvedValue(openedWith());
});

describe("AdminUserCouponNewLayout", () => {
  it("発行の記録を読み、見出しの下に画面の中身を出す", async () => {
    await renderLayout();

    expect(readView).toHaveBeenCalledWith(COUPON_ISSUE);
    expect(screen.getByRole("heading", { level: 1, name: "クーポンの発行" })).toBeVisible();
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("結果の分からない発行があれば、画面の中身の上に案内を出す", async () => {
    readView.mockResolvedValue(openedWith(sentView({ target: USER_ID })));
    await renderLayout();

    const notice = screen.getByRole("alert");
    expect(
      notice.compareDocumentPosition(screen.getByText("画面の中身")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("記録を読んでいるあいだは、画面の中身を出さない", async () => {
    readView.mockReturnValue(new Promise(() => undefined));
    await renderLayout();

    expect(screen.getByRole("heading", { level: 1, name: "クーポンの発行" })).toBeVisible();
    expect(screen.queryByText("画面の中身")).not.toBeInTheDocument();
  });
});
