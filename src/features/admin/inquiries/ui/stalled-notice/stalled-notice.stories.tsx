import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { AdminInquiryStalledNotice } from "./stalled-notice";

const meta = {
  title: "Features/Admin/Inquiries/StalledNotice",
  component: AdminInquiryStalledNotice,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "断られ続けて新しい分を受け取れていないことと、取り直す操作です。",
          "**自動では取り直しません。** 取り直しに失敗すると、書きかけが失われることがあります。",
        ].join(""),
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="flex flex-col items-center gap-2">
        <Story />
      </div>
    ),
  ],
  args: {
    subject: "やり取り",
    isStalled: true,
    isConnected: false,
    hasDraft: false,
    isRetaking: false,
    onRetake: () => undefined,
  },
} satisfies Meta<typeof AdminInquiryStalledNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 新しい分を受け取れていない状態。 */
export const Default: Story = {};

/** 書きかけがある状態。押す前に、失われることがあると伝える。 */
export const WithDraft: Story = { args: { hasDraft: true } };

/** 取り直している最中。操作の大きさは変わらず、押しても何も起きない。 */
export const Retaking: Story = { args: { isRetaking: true } };

/** つながった後の状態。届かなかった分があり得るので、取り直すまで伝え続ける。 */
export const Reconnected: Story = { args: { isConnected: true } };

/** 一覧での状態。入力欄が無いので、書きかけのことは伝えない。 */
export const List: Story = { args: { subject: "問い合わせ" } };

/** 一覧で、つながった後の状態。 */
export const ListReconnected: Story = { args: { subject: "問い合わせ", isConnected: true } };
