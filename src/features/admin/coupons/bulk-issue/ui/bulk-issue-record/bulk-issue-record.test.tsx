// @vitest-environment jsdom

import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { reportShown } = vi.hoisted(() => ({ reportShown: vi.fn() }));

vi.mock("@/adapters/client/api/submissions", () => ({
  submissionRecordPorts: { reportShown, isStillSignedIn: vi.fn() },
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

import type { BulkIssueState } from "../../form-state";
import { BulkIssueRecord } from "./bulk-issue-record";

const ACTIONS = recordedActions(() => Promise.resolve<BulkIssueState>(idleActionState()));

const treeOf = (view?: SubmissionView) => (
  <BulkIssueRecord actions={ACTIONS} opened={openedWith(view)} operation="bulk-issue">
    <p>画面の中身</p>
  </BulkIssueRecord>
);

vi.stubGlobal("IntersectionObserver", SeenObserver);

beforeEach(() => {
  reportShown.mockReset().mockResolvedValue(undefined);
});

describe("BulkIssueRecord", () => {
  it("片付いていない一括発行が無ければ、中身だけを出す", () => {
    render(treeOf());

    expect(screen.getByText("画面の中身")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("前の一括発行が成立していれば、それを伝え、見せたことを知らせる", async () => {
    render(treeOf(completedView()));

    expect(screen.getByText("前の一括発行は成立しています。")).toBeVisible();
    await waitFor(() =>
      expect(reportShown).toHaveBeenCalledExactlyOnceWith({
        operation: "bulk-issue",
        ref: PREVIOUS_REF,
      }),
    );
  });

  it("ここから確かめられない一括発行は、運用の担当へ確かめてもらい、中身も出したままにする", () => {
    render(treeOf(sentView({ expired: true })));

    expect(screen.getByText("運用の担当へ確かめてください。")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(treeOf(sentView()));

    expect((await axe(container)).violations).toEqual([]);
  });
});
