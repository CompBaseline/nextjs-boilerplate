import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { userEvent, within } from "storybook/test";

import { useHeldText } from "@/components/use-held-text";
import { failedActionState, idleActionState } from "@/model/action-state";

import { REPLY_BODY_FIELD } from "../../../form-names";
import { AdminInquiryReplyForm } from "./reply-form";

const meta = {
  title: "Features/Admin/Inquiries/Detail/ReplyForm",
  component: AdminInquiryReplyForm,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "回答の入力欄です。書きかけは囲む側が持ち、**成立したときだけ片付けます**。",
          "`⌘Enter` での送信は持ちません —— 運営の回答は書き上げてから送るもので、打ち終わりが",
          "そのまま送信になると書きかけが利用者へ届きます。",
        ].join(""),
      },
    },
  },
  args: {
    action: () => Promise.resolve(),
    bodyError: null,
    body: { text: "", keep: () => undefined, keepSent: () => undefined },
    formProps: {
      ref: { current: null },
      autoComplete: undefined,
      onInput: () => undefined,
      tabIndex: -1,
    },
    ignoresSend: () => false,
    isBlocked: false,
    outcomeOpen: false,
    pending: false,
    state: idleActionState(),
  },
  render: function Render(args) {
    return <AdminInquiryReplyForm {...args} body={useHeldText(null, REPLY_BODY_FIELD)} />;
  },
} satisfies Meta<typeof AdminInquiryReplyForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** まだ何も打っていない状態。 */
export const Default: Story = {};

/** 空のまま押した。送らずに、入力を促す文言を入力欄に紐づけて出す。 */
export const EmptySubmitted: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "回答する" }));
  },
};

/** 送信中。二重に送れないよう操作を閉じる。 */
export const Pending: Story = { args: { isBlocked: true, pending: true } };

/** 前回の回答の結果が分からないあいだ。本文を書き換えさせず、理由を欄に結ぶ。 */
export const OutcomeOpen: Story = { args: { outcomeOpen: true } };

/** 本文が契約を通らなかった状態。項目に文言が付く。 */
export const Invalid: Story = {
  args: {
    state: failedActionState({
      fieldErrors: { [REPLY_BODY_FIELD]: ["回答を入力してください。"] },
    }),
  },
};
