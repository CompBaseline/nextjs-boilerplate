// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { reportShown } = vi.hoisted(() => ({ reportShown: vi.fn() }));

vi.mock("@/adapters/client/api/submissions", () => ({
  submissionRecordPorts: { reportShown },
}));

import {
  completedView,
  openedWith,
  PREVIOUS_REF,
  recordedActions,
  SeenObserver,
  sentView,
} from "@/components/recorded-submission.fixture";
import { idleActionState } from "@/model/action-state";
import type { SubmissionView } from "@/model/submission-record";

import { COUPON_NEW_HEADING_ID } from "../../focus-target";
import type { IssueCouponState } from "../../form-state";
import { IssueRecord } from "./issue-record";

const ACTIONS = recordedActions(() => Promise.resolve<IssueCouponState>(idleActionState()));

const treeOf = (view?: SubmissionView) => (
  <IssueRecord actions={ACTIONS} opened={openedWith(view)} operation="issue" target="user-1">
    <p>画面の中身</p>
  </IssueRecord>
);

vi.stubGlobal("IntersectionObserver", SeenObserver);

beforeEach(() => {
  reportShown.mockReset().mockResolvedValue(undefined);
});

describe("IssueRecord", () => {
  it("片付いていない発行が無ければ、中身だけを出す", () => {
    render(treeOf());

    expect(screen.getByText("画面の中身")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("前の発行が成立していれば、それを伝え、見せたことを知らせる", async () => {
    render(treeOf(completedView()));

    expect(screen.getByText("前の発行は成立しています。")).toBeVisible();
    await waitFor(() =>
      expect(reportShown).toHaveBeenCalledExactlyOnceWith({
        operation: "issue",
        ref: PREVIOUS_REF,
      }),
    );
  });

  it("ここから確かめられない発行は、運用の担当へ確かめてもらい、中身も出したままにする", () => {
    render(treeOf(sentView({ expired: true })));

    expect(screen.getByText("運用の担当へ確かめてください。")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("案内の操作で案内が消えたら、画面の見出しへ focus を移す", async () => {
    render(
      <>
        <h1 id={COUPON_NEW_HEADING_ID} tabIndex={-1}>
          クーポンの発行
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
