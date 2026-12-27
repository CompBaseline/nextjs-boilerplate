import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { userEvent, within } from "storybook/test";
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
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { OpenedRecord, SubmissionStop, SubmissionView } from "@/model/submission-record";

import {
  CART_COUPONS,
  ORDERABLE_CART,
  PROFILE,
  SUBTOTAL_REFERENCE,
} from "../../../checkout.fixture";
import { PLACE_ORDER_CONFLICT, type PlaceOrderActions } from "../../../form-state";
import { OrderStage } from "../../../order-stage.fixture";
import { CheckoutConfirmView } from "../../view";

type SceneProps = {
  /** 送信する Server Action の組。 */
  actions: PlaceOrderActions;
  /** 画面を開いたときの記録。 */
  opened: OpenedRecord;
  /** 開いた後に替わる記録。 */
  next?: OpenedRecord;
};

/** 購入確認の画面に、案内を載せる。 */
function Scene({ actions, opened }: Omit<SceneProps, "next">) {
  return (
    <ContentContainer className="py-8">
      <OrderStage actions={actions} opened={opened}>
        <CheckoutConfirmView
          cart={ORDERABLE_CART}
          coupons={CART_COUPONS}
          profile={PROFILE}
          reference={SUBTOTAL_REFERENCE}
        />
      </OrderStage>
    </ContentContainer>
  );
}

/** 開いた後に、記録が別の値へ替わる画面を再現する。 */
function Switching({ next, opened, ...props }: SceneProps) {
  return <Scene {...props} opened={useSwitchedRecord(opened, next)} />;
}

const placed = () => Promise.resolve(succeededActionState("PURCHASE-CODE"));

/**
 * 新しい送信を止める Server Action の組を作る。
 *
 * @param stop - 止めた理由
 * @param view - 止めた後の状態
 * @returns Server Action の組
 */
function stoppedBy(stop: SubmissionStop, view?: SubmissionView | null): PlaceOrderActions {
  return recordedActions(placed, {
    conflict: PLACE_ORDER_CONFLICT,
    stoppedBy: stoppedReply(stop, view),
  });
}

/** 確定を押す。幅によって出ている側を押す。 */
async function press({ canvasElement }: { canvasElement: HTMLElement }) {
  const [button] = within(canvasElement).getAllByRole("button", { name: "注文を確定する" });
  if (button === undefined) throw new Error("注文を確定する操作が無い");

  await userEvent.click(button);
}

const meta = {
  title: "Features/Checkout/Confirm/OrderRecord",
  component: Switching,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component: "購入確認の画面に出る、結果の分からない購入と、止めた購入の案内です。",
      },
    },
  },
  args: {
    actions: recordedActions(placed, { conflict: PLACE_ORDER_CONFLICT }),
    opened: openedWith(),
  },
} satisfies Meta<typeof Switching>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 前の購入の結果が分からない。 */
export const Unknown: Story = {
  args: { opened: openedWith(sentView()) },
};

/** 前の購入の結果が分からない。スマホ幅。 */
export const UnknownOnMobile: Story = {
  args: { opened: openedWith(sentView()) },
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 前の購入の結果が分からないまま、確かめられる時間を過ぎた。 */
export const Expired: Story = {
  args: { opened: openedWith(sentView({ expired: true })) },
};

/** 前の購入が成立していて、まだ見せていなかった。 */
export const Completed: Story = {
  args: { opened: openedWith(completedView("PURCHASE-CODE")) },
};

/** 2 つの画面の記録が両方残った。 */
export const Parallel: Story = {
  args: { opened: openedWith(PARALLEL_VIEW) },
};

/** 何も押していないあいだに、ログインしている人が変わった。 */
export const PersonChanged: Story = {
  args: { opened: openedWith(), next: { ...openedWith(), person: "person-b" } },
};

/** 前の購入の結果が分からないのに、別のタブから送ろうとした。 */
export const SentWhileUnknown: Story = {
  args: { actions: stoppedBy("unsettled", sentView()) },
  play: press,
};

/** 前の注文を確かめたが、まだ結果が分からない。 */
export const StillUnknown: Story = {
  args: {
    opened: openedWith(sentView()),
    actions: recordedActions(
      () => Promise.resolve(failedActionState({ formError: null, kind: ErrorKind.CONFLICT })),
      { conflict: PLACE_ORDER_CONFLICT },
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "前の注文の結果を確かめる" }));
    await canvas.findByText(UNCONFIRMED_MESSAGE);
  },
};

/** 確かめられる時間を過ぎた購入があるのに、別のタブから送ろうとした。 */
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

/** 前の購入が、別の画面で確かめられて成立していた。 */
export const AlreadyCompleted: Story = {
  args: { actions: stoppedBy("already-completed", completedView()) },
  play: press,
};

/** 前の購入を、別の画面で終わらせていた。 */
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

/** 前の購入を確かめようとしたら、カートの内容が変わっていた。 */
export const CartChanged: Story = {
  args: {
    actions: recordedActions(placed, {
      conflict: PLACE_ORDER_CONFLICT,
      confirmStoppedBy: stoppedReply("content-changed", sentView()),
    }),
    opened: openedWith(sentView()),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "前の注文の結果を確かめる" }),
    );
  },
};
