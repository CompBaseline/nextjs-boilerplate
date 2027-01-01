import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mocked, userEvent, within } from "storybook/test";

import { HeldPortsFixture } from "@/components/held-ports.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";
import { sendInquiryMessageAction } from "../../../actions";
import { INQUIRY_MESSAGE_OPERATION } from "../../../form-names";
import {
  EMPTY_HISTORY,
  HISTORY,
  LATEST_HISTORY,
  LONG_BODY_HISTORY,
  MANY_HISTORY,
} from "../../../inquiry.fixture";
import { InquiryConversation } from "./conversation";

const PERSON = "A".repeat(22);
const SEAT = { person: PERSON, heldKey: `held-submission:${PERSON}:${INQUIRY_MESSAGE_OPERATION}` };

const meta = {
  title: "Features/Inquiry/Thread/Conversation",
  component: InquiryConversation,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "やり取りの表示と送信です。受信の状態・やり取りの枠・送信欄を縦に並べ、与えられた高さを",
          "分け合います。やり取りだけが枠の中で流れ、送信欄は常に下端に残ります。",
          "**カタログは購読先を持ちません。** 発券の口が「対象なし」を返すため、受信の状態は待機のまま",
          "止まります（msw のハンドラ `.storybook/msw/handlers.ts`）。",
        ].join(""),
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="flex h-[640px] flex-col">
        <HeldPortsFixture>
          <Story />
        </HeldPortsFixture>
      </div>
    ),
  ],
  args: { history: HISTORY, seat: SEAT },
} satisfies Meta<typeof InquiryConversation>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 日付をまたぐやり取り。 */
export const Default: Story = {};

/** まだ 1 通も無い状態。最初の 1 通を促す案内を出し、購読は始めない。 */
export const Empty: Story = { args: { history: EMPTY_HISTORY } };

/** 以前の分が残っている状態。先頭の上に、読む操作を置く。 */
export const HasEarlier: Story = { args: { history: LATEST_HISTORY } };

/** 以前の分が 2 回ぶん残っている状態。読み足しても読んでいた位置は動かず、最初の 1 通まで届くと操作が無くなる。 */
export const ManyEarlier: Story = { args: { history: MANY_HISTORY } };

/** 画面を開いたときに、以前の分だけを読めなかった状態。最新の分は読める。 */
export const EarlierUnread: Story = {
  args: { history: { ...LATEST_HISTORY, isEarlierUnread: true } },
};

/** 長い本文と、区切りの無い連続文字列。枠の中で流れ、送信欄は下端に残る。 */
export const LongBody: Story = { args: { history: LONG_BODY_HISTORY } };

/** 本文を送り、応答を待っている状態。送った本文は、応答が返るまで書き換えられない。 */
export const Sending: Story = {
  beforeEach: () => {
    mocked(sendInquiryMessageAction).mockReturnValue(new Promise(() => undefined));
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.type(canvas.getByLabelText("お問い合わせ内容"), "在庫はいつ戻りますか。");
    await userEvent.click(canvas.getByRole("button", { name: "送信" }));
    await canvas.findByRole("button", { name: "送信中" });
  },
};

/** 応答が返らず、送信が届いたか分からない状態。見出しは失敗と言い切らず、本文は書き換えられない。 */
export const OutcomeOpen: Story = {
  beforeEach: () => {
    mocked(sendInquiryMessageAction).mockResolvedValue(
      failedActionState({
        formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
        kind: ErrorKind.UNAVAILABLE,
      }),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.type(canvas.getByLabelText("お問い合わせ内容"), "在庫はいつ戻りますか。");
    await userEvent.click(canvas.getByRole("button", { name: "送信" }));
    await canvas.findByText("結果を確認できませんでした");
  },
};

/** 結果が分からないまま送り直し、権限の不足で断られた状態。本文は止めたまま、送信できなかったとは言わない。 */
export const ResendRefused: Story = {
  beforeEach: () => {
    mocked(sendInquiryMessageAction)
      .mockResolvedValue(
        failedActionState({
          formError: "この操作を実行する権限がありません。",
          kind: ErrorKind.PERMISSION_DENIED,
        }),
      )
      .mockResolvedValueOnce(
        failedActionState({
          formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
          kind: ErrorKind.UNAVAILABLE,
        }),
      );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.type(canvas.getByLabelText("お問い合わせ内容"), "在庫はいつ戻りますか。");
    await userEvent.click(canvas.getByRole("button", { name: "送信" }));
    await canvas.findByText(/現在サービスを利用できません/);
    await userEvent.click(canvas.getByRole("button", { name: "送信" }));
    await canvas.findByText(/実行する権限がありません/);
  },
};
