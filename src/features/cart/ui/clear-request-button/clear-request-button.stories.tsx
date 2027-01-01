import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { CartClearRequestButton } from "./clear-request-button";

const meta = {
  title: "Features/Cart/ClearRequestButton",
  component: CartClearRequestButton,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component:
          "脇の領域と drawer に置く、カートを空にする操作です。**確認は外枠が開きます**（`Features/Cart/ClearHost`）。",
      },
    },
  },
} satisfies Meta<typeof CartClearRequestButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 既定。 */
export const Default: Story = {};
