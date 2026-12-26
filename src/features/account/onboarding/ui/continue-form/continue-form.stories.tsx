import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { RegistrationContinueForm } from "./continue-form";

const meta = {
  title: "Features/Account/Onboarding/ContinueForm",
  component: RegistrationContinueForm,
  args: { attempt: "sample-attempt", retry: false },
  parameters: {
    docs: {
      description: {
        component: [
          "登録が済んだ後に、ログインを続けるためのフォームです。**カタログでは押しても続きません** —— ",
          "送り先はアプリの受け口で、カタログにはありません。",
        ].join(""),
      },
    },
  },
} satisfies Meta<typeof RegistrationContinueForm>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 登録を終えて、初めて続けるとき。 */
export const Default: Story = {};

/** ログインを完了できずに戻ってきたとき。案内を操作の上に出す。 */
export const Retry: Story = { args: { retry: true } };
