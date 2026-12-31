import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { InquiryStalledNotice } from "./stalled-notice";

const meta = {
  title: "Features/Inquiry/Thread/StalledNotice",
  component: InquiryStalledNotice,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "断られ続けて新しいやり取りを受け取れていないことと、取り直す操作です。",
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
  args: { isStalled: true, hasDraft: false, isRetaking: false, onRetake: () => undefined },
} satisfies Meta<typeof InquiryStalledNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 新しい分を受け取れていない状態。 */
export const Default: Story = {};

/** 書きかけがある状態。押す前に、失われることがあると伝える。 */
export const WithDraft: Story = { args: { hasDraft: true } };

/** 取り直している最中。操作の大きさは変わらず、押しても何も起きない。 */
export const Retaking: Story = { args: { isRetaking: true } };
