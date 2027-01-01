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
  OWN_REF,
  openedWith,
  PREVIOUS_REF,
  recordedActions,
  SeenObserver,
  sentView,
  stoppedReply,
} from "@/components/recorded-submission.fixture";
import { ToastProvider } from "@/components/shell/toaster/toaster";
import type { SubmissionView } from "@/model/submission-record";
import { ClaimStage, claimAnswer } from "../../../claim-stage.fixture";
import { CLAIM_CODE_FIELD } from "../../../form-names";
import { CLAIM_CONFLICT } from "../../../form-state";
import { WALLET_HEADING_ID } from "../../focus-target";
import { ClaimForm } from "../claim-form/claim-form";

const treeOf = (view?: SubmissionView) => (
  <ClaimStage opened={openedWith(view)}>
    <p>画面の中身</p>
  </ClaimStage>
);

beforeEach(() => {
  reportShown.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("IntersectionObserver", SeenObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ClaimRecord", () => {
  it("片付いていない受け取りが無ければ、中身だけを出す", () => {
    render(treeOf());

    expect(screen.getByText("画面の中身")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("前の受け取りが成立していれば、それを伝え、見せたことを知らせる", async () => {
    render(treeOf(completedView()));

    expect(screen.getByText("前の受け取りは成立しています。")).toBeVisible();
    await waitFor(() =>
      expect(reportShown).toHaveBeenCalledExactlyOnceWith({
        operation: "claim",
        ref: PREVIOUS_REF,
      }),
    );
  });

  it("成立の知らせが届かず次の受け取りが止まったら、成立を案内して、もう一度知らせる", async () => {
    const actions = recordedActions(claimAnswer, { conflict: CLAIM_CONFLICT });
    let isReported = true;
    const reserve = vi.fn((...sent: Parameters<typeof actions.reserve>) =>
      isReported
        ? actions.reserve(...sent)
        : Promise.resolve(
            stoppedReply("unsettled", {
              state: "completed",
              marks: [],
              ref: OWN_REF,
              receipt: null,
            }),
          ),
    );
    render(
      <ToastProvider>
        <ClaimStage actions={{ ...actions, reserve }}>
          <ClaimForm actions={{ ...actions, reserve }} />
        </ClaimStage>
      </ToastProvider>,
    );
    await userEvent.type(screen.getByLabelText("キャンペーンコード"), "SPRING-2026");
    await userEvent.click(screen.getByRole("button", { name: "受け取る" }));
    await waitFor(() => expect(reportShown).toHaveBeenCalledOnce());

    isReported = false;
    reportShown.mockImplementation(async () => {
      isReported = true;
    });
    await userEvent.type(screen.getByLabelText("キャンペーンコード"), "SUMMER-2026");
    await userEvent.click(screen.getByRole("button", { name: "受け取る" }));

    expect(await screen.findByText("前の受け取りは成立しています。")).toBeVisible();
    await waitFor(() => expect(reportShown).toHaveBeenCalledTimes(2));
    expect(reportShown).toHaveBeenLastCalledWith({ operation: "claim", ref: OWN_REF });
    expect(claimAnswer).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole("button", { name: "受け取る" }));
    await waitFor(() => expect(claimAnswer).toHaveBeenCalledTimes(2));
    expect(claimAnswer.mock.lastCall?.[0].get(CLAIM_CODE_FIELD)).toBe("SUMMER-2026");
    await waitFor(() => expect(reportShown).toHaveBeenCalledTimes(3));
  });

  it("ここから確かめられない受け取りは、この画面の一覧で確かめてもらい、中身も出したままにする", () => {
    render(treeOf(sentView({ expired: true })));

    expect(screen.getByText("クーポンの一覧で確かめてください。")).toBeVisible();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("画面の中身")).toBeVisible();
  });

  it("案内の操作で案内が消えたら、画面の見出しへ focus を移す", async () => {
    render(
      <>
        <h1 id={WALLET_HEADING_ID} tabIndex={-1}>
          クーポン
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
