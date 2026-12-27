import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fireEvent, fn, userEvent, within } from "storybook/test";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import {
  completedView,
  openedWith,
  PARALLEL_VIEW,
  recordedActions,
  sentView,
  stoppedReply,
  useSwitchedRecord,
} from "@/components/recorded-submission.fixture";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { UNCONFIRMED_MESSAGE } from "@/components/use-recorded-submission";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { OpenedRecord, SubmissionStop, SubmissionView } from "@/model/submission-record";

import { BULK_ISSUE_CONFLICT, type BulkIssueActions } from "../../form-state";
import { BulkIssueView } from "../../view";
import { BulkIssueRecord } from "./bulk-issue-record";

const UNREADABLE = {
  kind: "server",
  message: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
  requestId: "2741564515",
  retryable: true,
} as const;

type SceneProps = {
  /** 送信する Server Action の組。 */
  actions: BulkIssueActions;
  /** 画面を開いたときの記録。 */
  opened: OpenedRecord;
  /** 開いた後に替わる記録。 */
  next?: OpenedRecord;
  /** 画面の中身を読めなかったか。 */
  unreadable?: boolean;
};

/** 一括発行の画面に、案内を載せる。 */
function Scene({ actions, opened, unreadable = false }: Omit<SceneProps, "next">) {
  return (
    <ContentContainer className="py-8">
      <BulkIssueRecord actions={actions} opened={opened} operation="bulk">
        {unreadable ? (
          <ApiErrorAlert error={UNREADABLE} onRetry={fn()} />
        ) : (
          <BulkIssueView actions={actions} categoryOptions={[]} />
        )}
      </BulkIssueRecord>
    </ContentContainer>
  );
}

/** 開いた後に、記録が別の値へ替わる画面を再現する。 */
function Switching({ next, opened, ...props }: SceneProps) {
  return <Scene {...props} opened={useSwitchedRecord(opened, next)} />;
}

const issued = () =>
  Promise.resolve(
    succeededActionState({
      issuedAt: "2026-12-07T03:00:00Z",
      expiresAt: "2030-12-31T23:00:00Z",
      recipientCount: 1204,
      issuedCouponCount: 1204,
    }),
  );

/**
 * 新しい送信を止める Server Action の組を作る。
 *
 * @param stop - 止めた理由
 * @param view - 止めた後の状態
 * @returns Server Action の組
 */
function stoppedBy(stop: SubmissionStop, view?: SubmissionView | null): BulkIssueActions {
  return recordedActions(issued, {
    conflict: BULK_ISSUE_CONFLICT,
    stoppedBy: stoppedReply(stop, view),
  });
}

/** 発行の条件を入れて、確認から送る。 */
async function press({ canvasElement }: { canvasElement: HTMLElement }) {
  const canvas = within(canvasElement);

  await userEvent.click(canvas.getByLabelText("定額"));
  await userEvent.type(canvas.getByLabelText(/値引き額/), "5.00");
  await userEvent.click(canvas.getByLabelText("全商品"));
  fireEvent.change(canvas.getByLabelText("有効期限"), { target: { value: "2030-12-31T23:00" } });
  await userEvent.click(canvas.getByRole("button", { name: "内容を確認する" }));
  const dialog = await within(document.body).findByRole("alertdialog");
  await userEvent.click(within(dialog).getByRole("button", { name: "全員へ発行する" }));
}

const meta = {
  title: "Features/Admin/Coupons/BulkIssue/BulkIssueRecord",
  component: Switching,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component:
          "一括発行の画面に出る、結果の分からない一括発行と、止めた一括発行の案内です。確認を開いているあいだは、確認の中に出ます。",
      },
    },
  },
  args: {
    actions: recordedActions(issued, { conflict: BULK_ISSUE_CONFLICT }),
    opened: openedWith(),
  },
} satisfies Meta<typeof Switching>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 前の一括発行の結果が分からない。 */
export const Unknown: Story = {
  args: { opened: openedWith(sentView()) },
};

/** 前の一括発行の結果が分からない。スマホ幅。 */
export const UnknownOnMobile: Story = {
  args: { opened: openedWith(sentView()) },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 前の一括発行の結果が分からないまま、確かめられる時間を過ぎた。 */
export const Expired: Story = {
  args: { opened: openedWith(sentView({ expired: true })) },
};

/** 前の一括発行が成立していて、まだ見せていなかった。 */
export const Completed: Story = {
  args: { opened: openedWith(completedView()) },
};

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = {
  args: { opened: openedWith(PARALLEL_VIEW) },
};

/** 前の一括発行の結果が分からないまま、カテゴリを読めなかった。 */
export const Unreadable: Story = {
  args: { opened: openedWith(sentView()), unreadable: true },
};

/** 前の一括発行の結果が分からないまま、カテゴリを読めなかった。スマホ幅。 */
export const UnreadableOnMobile: Story = {
  args: { opened: openedWith(sentView()), unreadable: true },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 何も押していないあいだに、ログインしている人が変わった。 */
export const PersonChanged: Story = {
  args: { opened: openedWith(), next: { ...openedWith(), person: "person-b" } },
};

/** 前の一括発行の結果が分からないのに、別のタブから送ろうとした。 */
export const SentWhileUnknown: Story = {
  args: { actions: stoppedBy("unsettled", sentView()) },
  play: press,
};

/** 前の一括発行は成立していて、それを見せる前に、次を送ろうとした。 */
export const SentWhileCompleted: Story = {
  args: { actions: stoppedBy("unsettled", completedView()) },
  play: press,
};

/** 前の一括発行を確かめたが、まだ結果が分からない。 */
export const StillUnknown: Story = {
  args: {
    opened: openedWith(sentView()),
    actions: recordedActions(
      () => Promise.resolve(failedActionState({ formError: null, kind: ErrorKind.CONFLICT })),
      { conflict: BULK_ISSUE_CONFLICT },
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "前の一括発行の結果を確かめる" }));
    await canvas.findByText(UNCONFIRMED_MESSAGE);
  },
};

/** 確かめられる時間を過ぎた一括発行があるのに、別のタブから送ろうとした。 */
export const SentWhileExpired: Story = {
  args: { actions: stoppedBy("expired", sentView({ expired: true })) },
  play: press,
};

/** 2 つのタブで同時に押した。 */
export const Collided: Story = {
  args: { actions: stoppedBy("collided") },
  play: press,
};

/** 開いた後に、別の画面で成立していた。 */
export const Outdated: Story = {
  args: { actions: stoppedBy("outdated", completedView()) },
  play: press,
};

/** 開いた後に、別の画面で成立していた。スマホ幅。 */
export const OutdatedOnMobile: Story = {
  args: { actions: stoppedBy("outdated", completedView()) },
  globals: { viewport: { value: "mobile2", isRotated: false } },
  play: press,
};

/** 前の一括発行が、別の画面で確かめられて成立していた。 */
export const AlreadyCompleted: Story = {
  args: { actions: stoppedBy("already-completed", completedView()) },
  play: press,
};

/** 前の一括発行を、別の画面で終わらせていた。 */
export const AlreadyEnded: Story = {
  args: { actions: stoppedBy("already-ended") },
  play: press,
};

/** 別の人がログインした後の、古い画面から押した。 */
export const PersonChangedOnSend: Story = {
  args: { actions: stoppedBy("person-changed", null) },
  play: press,
};

/** 別の画面での成立で止めた後に、ログインしている人が変わった。 */
export const PersonChangedAfterStop: Story = {
  args: {
    actions: stoppedBy("outdated", completedView()),
    next: { ...openedWith(), person: "person-b" },
  },
  play: press,
};

/** ログインしている人を確かめられない。 */
export const PersonUnidentified: Story = {
  args: { actions: stoppedBy("person-unidentified", null) },
  play: press,
};

/** 送信の記録が届かなかった。 */
export const RecordMissing: Story = {
  args: { actions: stoppedBy("record-missing", null) },
  play: press,
};

/** 結果の分からない操作が多く、記録を置けない。 */
export const NoRoom: Story = {
  args: { actions: stoppedBy("no-room") },
  play: press,
};

/** 内容が長すぎて、記録できない。 */
export const TooLong: Story = {
  args: { actions: stoppedBy("content-too-long") },
  play: press,
};
