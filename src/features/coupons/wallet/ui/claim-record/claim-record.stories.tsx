import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn, userEvent, within } from "storybook/test";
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

import { ClaimStage } from "../../../claim-stage.fixture";
import { FIXTURE_NOW, HELD_COUPONS } from "../../../coupons.fixture";
import { CLAIM_CONFLICT, type ClaimCouponActions, LONG_CODE_MESSAGE } from "../../../form-state";
import { WalletView } from "../../view";

const UNREADABLE = {
  kind: "server",
  message: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
  requestId: "2741564515",
  retryable: true,
} as const;

type SceneProps = {
  /** 送信する Server Action の組。 */
  actions: ClaimCouponActions;
  /** 画面を開いたときの記録。 */
  opened: OpenedRecord;
  /** 開いた後に替わる記録。 */
  next?: OpenedRecord;
  /** 画面の中身を読めなかったか。 */
  unreadable?: boolean;
};

/** 保有クーポンの画面に、案内を載せる。 */
function Scene({ actions, opened, unreadable = false }: Omit<SceneProps, "next">) {
  return (
    <ContentContainer className="py-8">
      <ClaimStage actions={actions} opened={opened}>
        {unreadable ? (
          <ApiErrorAlert error={UNREADABLE} onRetry={fn()} />
        ) : (
          <WalletView actions={actions} coupons={HELD_COUPONS} now={FIXTURE_NOW} />
        )}
      </ClaimStage>
    </ContentContainer>
  );
}

/** 開いた後に、記録が別の値へ替わる画面を再現する。 */
function Switching({ next, opened, ...props }: SceneProps) {
  return <Scene {...props} opened={useSwitchedRecord(opened, next)} />;
}

const claimed = () => Promise.resolve(succeededActionState(undefined));

/**
 * 新しい送信を止める Server Action の組を作る。
 *
 * @param stop - 止めた理由
 * @param view - 止めた後の状態
 * @returns Server Action の組
 */
function stoppedBy(stop: SubmissionStop, view?: SubmissionView | null): ClaimCouponActions {
  return recordedActions(claimed, {
    conflict: CLAIM_CONFLICT,
    stoppedBy: stoppedReply(stop, view),
  });
}

/** コードを入れて、受け取りを押す。 */
async function press({ canvasElement }: { canvasElement: HTMLElement }) {
  const canvas = within(canvasElement);

  await userEvent.type(canvas.getByLabelText("キャンペーンコード"), "WELCOME-2026");
  await userEvent.click(canvas.getByRole("button", { name: "受け取る" }));
}

const meta = {
  title: "Features/Coupons/Wallet/ClaimRecord",
  component: Switching,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component:
          "保有クーポンの画面に出る、結果の分からない受け取りと、止めた受け取りの案内です。",
      },
    },
  },
  args: {
    actions: recordedActions(claimed, { conflict: CLAIM_CONFLICT }),
    opened: openedWith(),
  },
} satisfies Meta<typeof Switching>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 前の受け取りの結果が分からない。 */
export const Unknown: Story = {
  args: { opened: openedWith(sentView()) },
};

/** 前の受け取りの結果が分からない。スマホ幅。 */
export const UnknownOnMobile: Story = {
  args: { opened: openedWith(sentView()) },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 前の受け取りの結果が分からないまま、確かめられる時間を過ぎた。 */
export const Expired: Story = {
  args: { opened: openedWith(sentView({ expired: true })) },
};

/** 前の受け取りが成立していて、まだ見せていなかった。 */
export const Completed: Story = {
  args: { opened: openedWith(completedView()) },
};

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = {
  args: { opened: openedWith(PARALLEL_VIEW) },
};

/** 前の受け取りの結果が分からないまま、一覧を読めなかった。 */
export const Unreadable: Story = {
  args: { opened: openedWith(sentView()), unreadable: true },
};

/** 前の受け取りの結果が分からないまま、一覧を読めなかった。スマホ幅。 */
export const UnreadableOnMobile: Story = {
  args: { opened: openedWith(sentView()), unreadable: true },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 何も押していないあいだに、ログインしている人が変わった。 */
export const PersonChanged: Story = {
  args: { opened: openedWith(), next: { ...openedWith(), person: "person-b" } },
};

/** 前の受け取りの結果が分からないのに、別のタブから送ろうとした。 */
export const SentWhileUnknown: Story = {
  args: { actions: stoppedBy("unsettled", sentView()) },
  play: press,
};

/** 前の受け取りは成立していて、それを見せる前に、次を送ろうとした。 */
export const SentWhileCompleted: Story = {
  args: { actions: stoppedBy("unsettled", completedView()) },
  play: press,
};

/** 前の受け取りを確かめたが、まだ結果が分からない。 */
export const StillUnknown: Story = {
  args: {
    opened: openedWith(sentView()),
    actions: recordedActions(
      () => Promise.resolve(failedActionState({ formError: null, kind: ErrorKind.CONFLICT })),
      { conflict: CLAIM_CONFLICT },
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "前の受け取りの結果を確かめる" }));
    await canvas.findByText(UNCONFIRMED_MESSAGE);
  },
};

/** 確かめられる時間を過ぎた受け取りがあるのに、別のタブから送ろうとした。 */
export const SentWhileExpired: Story = {
  args: { actions: stoppedBy("expired", sentView({ expired: true })) },
  play: press,
};

/** 2 つのタブで同時に押した。 */
export const Collided: Story = {
  args: { actions: stoppedBy("collided") },
  play: press,
};

/** 2 つのタブで同時に押し、片方が先に成立した。 */
export const CollidedWithCompleted: Story = {
  args: { actions: stoppedBy("collided-with-completed", completedView()) },
  play: press,
};

/** 前の受け取りが、別の画面で確かめられて成立していた。 */
export const AlreadyCompleted: Story = {
  args: { actions: stoppedBy("already-completed", completedView()) },
  play: press,
};

/** 前の受け取りを、別の画面で終わらせていた。 */
export const AlreadyEnded: Story = {
  args: { actions: stoppedBy("already-ended") },
  play: press,
};

/** 別の人がログインした後の、古い画面から押した。 */
export const PersonChangedOnSend: Story = {
  args: { actions: stoppedBy("person-changed", null) },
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

/** コードが長すぎて、記録できない。 */
export const CodeTooLong: Story = {
  args: {
    actions: recordedActions(() =>
      Promise.resolve(failedActionState({ fieldErrors: { code: [LONG_CODE_MESSAGE] } })),
    ),
  },
  play: press,
};
