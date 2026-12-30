import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fireEvent, fn, userEvent, within } from "storybook/test";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import {
  completedView,
  openedWith,
  recordScenes,
  sentView,
  UNREADABLE_ERROR,
  useSwitchedRecord,
} from "@/components/recorded-submission.fixture";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { UNCONFIRMED_MESSAGE } from "@/components/use-recorded-submission";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { OpenedRecord } from "@/model/submission-record";

import { BULK_ISSUE_CONFLICT, type BulkIssueActions } from "../../form-state";
import {
  PREVIOUS_CATEGORY_ID,
  PREVIOUS_TERMS,
  recordedBulkIssue,
} from "../../recorded-bulk-issue.fixture";
import { clipScopeName } from "../../scope-name";
import { BulkIssueView } from "../../view";
import { BulkIssueRecord } from "./bulk-issue-record";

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
          <ApiErrorAlert error={UNREADABLE_ERROR} onRetry={fn()} />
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
 * 発行の条件を入れて、確認を開く。
 *
 * @param canvasElement - story の画面
 * @returns 開いた確認
 */
async function openConfirmation(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);

  await userEvent.click(canvas.getByLabelText("定額"));
  await userEvent.type(canvas.getByLabelText(/値引き額/), "5.00");
  await userEvent.click(canvas.getByLabelText("全商品"));
  fireEvent.change(canvas.getByLabelText("有効期限"), { target: { value: "2030-12-31T23:00" } });
  await userEvent.click(canvas.getByRole("button", { name: "内容を確認する" }));

  return within(document.body).findByRole("alertdialog");
}

/** 発行の条件を入れて、確認から送る。 */
async function press({ canvasElement }: { canvasElement: HTMLElement }) {
  const dialog = await openConfirmation(canvasElement);
  await userEvent.click(within(dialog).getByRole("button", { name: "全員へ発行する" }));
}

/** 前の一括発行の結果を確かめる。 */
async function check({ canvasElement }: { canvasElement: HTMLElement }) {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole("button", { name: "前の一括発行の結果を確かめる" }));
  await canvas.findByText("別の画面で一括発行が成立しています");
}

/** 長さの上限まで使った、対象の名前。 */
const LONG_NAME = clipScopeName(
  "季節の贈り物に選ばれている産地直送の野菜と果物とその加工品をまとめたカテゴリ",
);

const SCENES = recordScenes({
  answer: issued,
  conflict: BULK_ISSUE_CONFLICT,
  disclosed: PREVIOUS_TERMS,
});
const MOBILE = { viewport: { value: "mobile2", isRotated: false } };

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
    actions: recordedBulkIssue(issued),
    opened: openedWith(),
  },
} satisfies Meta<typeof Switching>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 前の一括発行の結果が分からない。 */
export const Unknown: Story = SCENES.unknown;

/** 前の一括発行の結果が分からない。スマホ幅。 */
export const UnknownOnMobile: Story = { ...SCENES.unknown, globals: MOBILE };

/** 前の一括発行の結果が分からないまま、確認を開いた。前の条件と、これから送る条件が並ぶ。 */
export const UnknownInDialog: Story = {
  ...SCENES.unknown,
  play: async ({ canvasElement }) => {
    await openConfirmation(canvasElement);
  },
};

/** 前の一括発行の結果が分からないまま、確認を開いた。スマホ幅。 */
export const UnknownInDialogOnMobile: Story = { ...UnknownInDialog, globals: MOBILE };

/** 前の一括発行の結果が分からず、対象の名前も残っていない。 */
export const UnknownWithoutName: Story = {
  args: { opened: openedWith(sentView({ disclosed: { ...PREVIOUS_TERMS, labels: [] } })) },
};

/** 前の一括発行の結果が分からず、対象の名前が長い。スマホ幅。 */
export const UnknownWithLongName: Story = {
  args: {
    opened: openedWith(
      sentView({
        disclosed: { ...PREVIOUS_TERMS, labels: [[`category:${PREVIOUS_CATEGORY_ID}`, LONG_NAME]] },
      }),
    ),
  },
  globals: MOBILE,
};

/** 前の一括発行の結果が分からず、その条件も読めない。 */
export const UnknownWithUnreadableTerms: Story = {
  args: { opened: openedWith(sentView({ disclosed: { content: [], labels: [] } })) },
};

/** 前の一括発行を確かめようとしたら、別の画面で成立していた。 */
export const ResentWhileOutdated: Story = { ...SCENES.resentWhileOutdated, play: check };

/** 前の一括発行を確かめようとしたら、別の画面で成立していた。スマホ幅。 */
export const ResentWhileOutdatedOnMobile: Story = { ...ResentWhileOutdated, globals: MOBILE };

/** 前の一括発行の結果が分からないまま、確かめられる時間を過ぎた。 */
export const Expired: Story = SCENES.expired;

/** 前の一括発行が成立していて、まだ見せていなかった。 */
export const Completed: Story = {
  args: { opened: openedWith(completedView()) },
};

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = SCENES.parallel;

/** 前の一括発行の結果が分からないまま、カテゴリを読めなかった。 */
export const Unreadable: Story = {
  args: { opened: openedWith(sentView({ disclosed: PREVIOUS_TERMS })), unreadable: true },
};

/** 前の一括発行の結果が分からないまま、カテゴリを読めなかった。スマホ幅。 */
export const UnreadableOnMobile: Story = { ...Unreadable, globals: MOBILE };

/** 何も押していないあいだに、ログインしている人が変わった。 */
export const PersonChanged: Story = SCENES.personChanged;

/** 前の一括発行の結果が分からないのに、別のタブから送ろうとした。 */
export const SentWhileUnknown: Story = { ...SCENES.sentWhileUnknown, play: press };

/** 前の一括発行は成立していて、それを見せる前に、次を送ろうとした。 */
export const SentWhileCompleted: Story = { ...SCENES.sentWhileCompleted, play: press };

/** 前の一括発行を確かめたが、まだ結果が分からない。 */
export const StillUnknown: Story = {
  args: {
    opened: openedWith(sentView({ disclosed: PREVIOUS_TERMS })),
    actions: recordedBulkIssue(() =>
      Promise.resolve(failedActionState({ formError: null, kind: ErrorKind.CONFLICT })),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "前の一括発行の結果を確かめる" }));
    await canvas.findByText(UNCONFIRMED_MESSAGE);
  },
};

/** 確かめられる時間を過ぎた一括発行があるのに、別のタブから送ろうとした。 */
export const SentWhileExpired: Story = { ...SCENES.sentWhileExpired, play: press };

/** 2 つのタブで同時に押した。 */
export const Collided: Story = { ...SCENES.collided, play: press };

/** 開いた後に、別の画面で成立していた。 */
export const Outdated: Story = { ...SCENES.outdated, play: press };

/** 開いた後に、別の画面で成立していた。スマホ幅。 */
export const OutdatedOnMobile: Story = { ...SCENES.outdated, globals: MOBILE, play: press };

/** 前の一括発行が、別の画面で確かめられて成立していた。 */
export const AlreadyCompleted: Story = { ...SCENES.alreadyCompleted, play: press };

/** 前の一括発行を、別の画面で終わらせていた。 */
export const AlreadyEnded: Story = { ...SCENES.alreadyEnded, play: press };

/** 別の人がログインした後の、古い画面から押した。 */
export const PersonChangedOnSend: Story = { ...SCENES.personChangedOnSend, play: press };

/** 別の画面での成立で止めた後に、ログインしている人が変わった。 */
export const PersonChangedAfterStop: Story = { ...SCENES.personChangedAfterStop, play: press };

/** ログインしている人を確かめられない。 */
export const PersonUnidentified: Story = { ...SCENES.personUnidentified, play: press };

/** 送信の記録が届かなかった。 */
export const RecordMissing: Story = { ...SCENES.recordMissing, play: press };

/** 結果の分からない操作が多く、記録を置けない。 */
export const NoRoom: Story = { ...SCENES.noRoom, play: press };

/** 内容が長すぎて、記録できない。 */
export const TooLong: Story = { ...SCENES.tooLong, play: press };
