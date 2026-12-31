import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mocked, userEvent, within } from "storybook/test";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { withdrawAction } from "../../../actions";
import { WITHDRAW_TARGET, type WithdrawFormState } from "../../../form-state";
import { WithdrawButton } from "./withdraw-button";

/** 確認を開く。dialog は portal で `body` の側へ出るため、canvas の内側からは辿れない。 */
async function openConfirm(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "退会する" }));
  await within(document.body).findByRole("alertdialog");
}

/** 確認を開いて送り、出た見出しまで待つ。 */
async function submitAndExpect(canvasElement: HTMLElement, title: string) {
  await openConfirm(canvasElement);

  const dialog = within(await within(document.body).findByRole("alertdialog"));
  await userEvent.click(dialog.getByRole("button", { name: "退会する" }));
  await dialog.findByText(title);
}

const CONFLICTED: WithdrawFormState = failedActionState({
  formError: "進行中の購入が残っているため退会できません。",
  kind: ErrorKind.CONFLICT,
});

const UNAVAILABLE: WithdrawFormState = failedActionState({
  formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
  kind: ErrorKind.UNAVAILABLE,
});

const meta = {
  title: "Features/Account/Mypage/WithdrawButton",
  component: WithdrawButton,
  parameters: {
    layout: "centered",
    docs: {
      story: { inline: false, iframeHeight: 480 },
      description: {
        component: [
          "退会の操作です。押すと確認が開き、**確定するまで dialog は閉じません** —— 送信中の表示も失敗の文言もこの中に出ます。",
          "閉じるのは成立して画面が変わるときだけです。カタログでは送信先を差し替えてあります。",
        ].join(""),
      },
    },
  },
  decorators: [
    (Story) => (
      <ScreenPersonBoundary>
        <Story />
      </ScreenPersonBoundary>
    ),
  ],
} satisfies Meta<typeof WithdrawButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 押す前。 */
export const Default: Story = {};

/** 確認を開いた状態。何が戻せないのかを先に書く。 */
export const Confirming: Story = {
  play: async ({ canvasElement }) => {
    await openConfirm(canvasElement);
  },
};

/**
 * 進行中の購入が残って退会できなかった状態。
 *
 * @remarks
 * 送信先は Server Action で、カタログでは差し替えてあります。失敗は props では作れないため、
 * 戻り値の側から作ります。
 */
export const Failed: Story = {
  beforeEach: () => {
    mocked(withdrawAction).mockResolvedValue(CONFLICTED);
  },
  play: async ({ canvasElement }) => {
    await submitAndExpect(canvasElement, "退会できませんでした");
  },
};

/** 応答が返らず、退会できたか分からない状態。見出しは失敗と言い切らない。 */
export const OutcomeUnknown: Story = {
  beforeEach: () => {
    mocked(withdrawAction).mockResolvedValue(withOpenSubmission(UNAVAILABLE, WITHDRAW_TARGET));
  },
  play: async ({ canvasElement }) => {
    await submitAndExpect(canvasElement, "結果を確認できませんでした");
  },
};

/** 結果の分からない送信の後に断られた状態。見出しはそのままで、理由は直近のものが出る。 */
export const RefusedAfterUnknown: Story = {
  beforeEach: () => {
    mocked(withdrawAction).mockResolvedValue(withOpenSubmission(CONFLICTED, WITHDRAW_TARGET));
  },
  play: async ({ canvasElement }) => {
    await submitAndExpect(canvasElement, "結果を確認できませんでした");
  },
};
