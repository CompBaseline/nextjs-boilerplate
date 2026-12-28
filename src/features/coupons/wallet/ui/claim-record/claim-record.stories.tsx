import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn, userEvent, within } from "storybook/test";
import { ApiErrorAlert } from "@/components/app-starter/api-error-feedback/api-error-feedback";
import {
  completedView,
  openedWith,
  recordedActions,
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

import { ClaimStage } from "../../../claim-stage.fixture";
import { FIXTURE_NOW, HELD_COUPONS } from "../../../coupons.fixture";
import { CLAIM_CONFLICT, type ClaimCouponActions, LONG_CODE_MESSAGE } from "../../../form-state";
import { WalletView } from "../../view";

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
          <ApiErrorAlert error={UNREADABLE_ERROR} onRetry={fn()} />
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

/** コードを入れて、受け取りを押す。 */
async function press({ canvasElement }: { canvasElement: HTMLElement }) {
  const canvas = within(canvasElement);

  await userEvent.type(canvas.getByLabelText("キャンペーンコード"), "WELCOME-2026");
  await userEvent.click(canvas.getByRole("button", { name: "受け取る" }));
}

const SCENES = recordScenes({ answer: claimed, conflict: CLAIM_CONFLICT });
const MOBILE = { viewport: { value: "mobile2", isRotated: false } };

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
export const Unknown: Story = SCENES.unknown;

/** 前の受け取りの結果が分からない。スマホ幅。 */
export const UnknownOnMobile: Story = { ...SCENES.unknown, globals: MOBILE };

/** 前の受け取りの結果が分からないまま、確かめられる時間を過ぎた。 */
export const Expired: Story = SCENES.expired;

/** 前の受け取りが成立していて、まだ見せていなかった。 */
export const Completed: Story = {
  args: { opened: openedWith(completedView()) },
};

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = SCENES.parallel;

/** 前の受け取りの結果が分からないまま、一覧を読めなかった。 */
export const Unreadable: Story = {
  args: { opened: openedWith(sentView()), unreadable: true },
};

/** 前の受け取りの結果が分からないまま、一覧を読めなかった。スマホ幅。 */
export const UnreadableOnMobile: Story = { ...Unreadable, globals: MOBILE };

/** 何も押していないあいだに、ログインしている人が変わった。 */
export const PersonChanged: Story = SCENES.personChanged;

/** 前の受け取りの結果が分からないのに、別のタブから送ろうとした。 */
export const SentWhileUnknown: Story = { ...SCENES.sentWhileUnknown, play: press };

/** 前の受け取りは成立していて、それを見せる前に、次を送ろうとした。 */
export const SentWhileCompleted: Story = { ...SCENES.sentWhileCompleted, play: press };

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
export const SentWhileExpired: Story = { ...SCENES.sentWhileExpired, play: press };

/** 2 つのタブで同時に押した。 */
export const Collided: Story = { ...SCENES.collided, play: press };

/** 2 つのタブで同時に押し、片方が先に成立した。 */
export const CollidedWithCompleted: Story = { ...SCENES.collidedWithCompleted, play: press };

/** 前の受け取りが、別の画面で確かめられて成立していた。 */
export const AlreadyCompleted: Story = { ...SCENES.alreadyCompleted, play: press };

/** 前の受け取りを、別の画面で終わらせていた。 */
export const AlreadyEnded: Story = { ...SCENES.alreadyEnded, play: press };

/** 別の人がログインした後の、古い画面から押した。 */
export const PersonChangedOnSend: Story = { ...SCENES.personChangedOnSend, play: press };

/** ログインしている人を確かめられない。 */
export const PersonUnidentified: Story = { ...SCENES.personUnidentified, play: press };

/** 送信の記録が届かなかった。 */
export const RecordMissing: Story = { ...SCENES.recordMissing, play: press };

/** 結果の分からない操作が多く、記録を置けない。 */
export const NoRoom: Story = { ...SCENES.noRoom, play: press };

/** コードが長すぎて、記録できない。 */
export const CodeTooLong: Story = {
  args: {
    actions: recordedActions(() =>
      Promise.resolve(failedActionState({ fieldErrors: { code: [LONG_CODE_MESSAGE] } })),
    ),
  },
  play: press,
};
