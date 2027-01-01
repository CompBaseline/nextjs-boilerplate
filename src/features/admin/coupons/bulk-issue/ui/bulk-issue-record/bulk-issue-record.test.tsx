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

import { BULK_ISSUE_HEADING_ID } from "../../focus-target";
import type { BulkIssueState } from "../../form-state";
import { PREVIOUS_TERMS } from "../../recorded-bulk-issue.fixture";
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
    render(treeOf(sentView({ expired: true, disclosed: PREVIOUS_TERMS })));

    expect(screen.getByText("運用の担当へ確かめてください。")).toBeVisible();
    expect(screen.getByText("前の一括発行の条件")).toBeVisible();
    expect(screen.getAllByRole("definition")).toHaveLength(3);
    expect(screen.getAllByRole("button").map(({ textContent }) => textContent)).toEqual([
      "確かめたので、新しく始める",
    ]);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("結果の分からない一括発行には、送った条件を添え、確かめる操作を出す", () => {
    render(treeOf(sentView({ disclosed: PREVIOUS_TERMS })));

    expect(screen.getByText("前の一括発行の条件")).toBeVisible();
    expect(screen.getAllByRole("term").map(({ textContent }) => textContent)).toEqual([
      "値引き",
      "値引きの対象",
      "有効期限（日本時間）",
    ]);
    expect(screen.getAllByRole("definition").map(({ textContent }) => textContent)).toEqual([
      "20% 引き（1 回 50 ドルまで）",
      "カテゴリ：食品",
      "2030/10/01 10:00",
    ]);
    expect(screen.getByRole("button", { name: "前の一括発行の結果を確かめる" })).toBeVisible();
  });

  it.each([
    ["渡されていなければ", undefined],
    ["読めなければ", { content: [], labels: [] }],
  ])("送った条件が%s、そのことを伝え、終わらせる操作だけを出す", (_, disclosed) => {
    render(treeOf(sentView({ disclosed })));

    expect(screen.getByText("前の一括発行の条件を読めませんでした。")).toBeVisible();
    expect(screen.getAllByRole("button").map(({ textContent }) => textContent)).toEqual([
      "確かめたので、新しく始める",
    ]);
  });

  it("案内の操作で案内が消えたら、画面の見出しへ focus を移す", async () => {
    render(
      <>
        <h1 id={BULK_ISSUE_HEADING_ID} tabIndex={-1}>
          クーポン一括発行
        </h1>
        {treeOf(sentView())}
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "確かめたので、新しく始める" }));

    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = render(treeOf(sentView({ disclosed: PREVIOUS_TERMS })));

    expect((await axe(container)).violations).toEqual([]);
  });
});
