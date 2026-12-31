// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { reportShown } = vi.hoisted(() => ({ reportShown: vi.fn() }));

vi.mock("@/adapters/client/api/submissions", () => ({
  submissionRecordPorts: { reportShown },
}));

import {
  completedView,
  openedWith,
  PREVIOUS_REF,
  SeenObserver,
  sentView,
} from "@/components/recorded-submission.fixture";
import { PURCHASE_HISTORY_PATH, purchaseDetailPath } from "@/features/purchases/facade/paths/paths";
import type { SubmissionView } from "@/model/submission-record";
import { OrderStage } from "../../../order-stage.fixture";
import { CHECKOUT_HEADING_ID } from "../../focus-target";

const treeOf = (view?: SubmissionView) => (
  <OrderStage opened={openedWith(view)}>
    <p>画面の中身</p>
  </OrderStage>
);

beforeEach(() => {
  reportShown.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("IntersectionObserver", SeenObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OrderRecord", () => {
  it("片付いていない購入が無ければ、中身だけを出す", () => {
    render(treeOf());

    expect(screen.getByText("画面の中身")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("前の購入が成立していれば、控えへ導き、見せたことを知らせる", async () => {
    render(treeOf(completedView("PURCHASE-CODE")));

    expect(screen.getByText("前の注文は成立しています。")).toBeVisible();
    expect(screen.getByRole("link", { name: "控えを見る" })).toHaveAttribute(
      "href",
      purchaseDetailPath("PURCHASE-CODE"),
    );
    await waitFor(() =>
      expect(reportShown).toHaveBeenCalledExactlyOnceWith({
        operation: "order",
        ref: PREVIOUS_REF,
      }),
    );
  });

  it("ここから確かめられない購入は、購入履歴へ導き、中身も出したままにする", () => {
    render(treeOf(sentView({ expired: true })));

    expect(screen.getByRole("link", { name: "購入履歴を見る" })).toHaveAttribute(
      "href",
      PURCHASE_HISTORY_PATH,
    );
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("案内の操作で案内が消えたら、画面の見出しへ focus を移す", async () => {
    render(
      <>
        <h1 id={CHECKOUT_HEADING_ID} tabIndex={-1}>
          購入確認
        </h1>
        {treeOf(sentView())}
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "確かめたので、新しく始める" }));

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(treeOf(sentView()));

    expect((await axe(container)).violations).toEqual([]);
  });
});
