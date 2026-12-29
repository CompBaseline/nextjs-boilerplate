import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { failedActionState, idleActionState } from "@/model/action-state";

import { HeldNotice } from "./held-notice";

const NOTHING = {
  state: idleActionState(),
  outcomeOpen: false,
  isChecking: false,
  isUnverifiable: false,
  earlierCompletions: 0,
  recheck: () => undefined,
} as const;

const FAILED = failedActionState({
  formError: "しばらくしてから、もう一度お試しください。",
});

const meta = {
  title: "Feedback/HeldNotice",
  component: HeldNotice,
  args: {
    held: NOTHING,
    failureTitle: "送信できませんでした",
    openTitle: "結果を確認できませんでした",
  },
} satisfies Meta<typeof HeldNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 前の送信が届いたかを確かめている。 */
export const Checking: Story = { args: { held: { ...NOTHING, isChecking: true } } };

/** 確かめられず、新しい送信を止めている。 */
export const Unverifiable: Story = { args: { held: { ...NOTHING, isUnverifiable: true } } };

/** 前の送信は届いていた。 */
export const EarlierCompleted: Story = { args: { held: { ...NOTHING, earlierCompletions: 1 } } };

/** 送信は成立しなかった。 */
export const Failed: Story = { args: { held: { ...NOTHING, state: FAILED } } };

/** 送信が届いたか分からない。 */
export const OutcomeOpen: Story = {
  args: { held: { ...NOTHING, state: FAILED, outcomeOpen: true } },
};
