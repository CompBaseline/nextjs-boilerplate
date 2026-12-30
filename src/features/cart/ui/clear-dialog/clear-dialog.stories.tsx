import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen } from "storybook/test";

import { ScreenPersonBoundary } from "@/components/viewer-boundary.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";

import { CART_TARGET } from "../../cart-target";
import type { CartClearing } from "../../use-cart-clearing";
import { CartClearDialog } from "./clear-dialog";

const UNAVAILABLE = failedActionState<void>({
  formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
  kind: ErrorKind.UNAVAILABLE,
});

const OPEN: CartClearing = {
  open: fn(),
  isOpen: true,
  dialog: {
    failureRef: { current: null },
    onOpenChange: fn(),
    onOpenAutoFocus: fn(),
    onCloseAutoFocus: fn(),
  },
  pending: false,
  state: idleActionState(),
  submit: fn(),
};

/** 失敗の知らせへ focus を移す。`args` の開閉の操作は差し替えてあり、開いたときの移動が起きない。 */
const focusFailure: NonNullable<Story["play"]> = async () => {
  const failure = (await screen.findByRole("alert")).closest<HTMLElement>('[tabindex="-1"]');
  failure?.focus();

  await expect(failure).toHaveFocus();
};

const meta = {
  title: "Features/Cart/ClearDialog",
  component: CartClearDialog,
  parameters: {
    layout: "centered",
    docs: {
      story: { inline: false, iframeHeight: 420 },
      description: {
        component: [
          "カートを空にする確認です。**送信中は、画面を離れるとき以外は閉じません。**",
          "通らなかった理由は、この中に出ます。",
        ].join(""),
      },
    },
  },
  args: { clearing: OPEN },
  decorators: [
    (Story) => (
      <ScreenPersonBoundary>
        <Story />
      </ScreenPersonBoundary>
    ),
  ],
} satisfies Meta<typeof CartClearDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 開いた直後。 */
export const Open: Story = {};

/** 送信中。どちらの操作も押せない。 */
export const Submitting: Story = {
  args: { clearing: { ...OPEN, pending: true } },
};

/** 断られた状態。 */
export const Refused: Story = {
  args: {
    clearing: {
      ...OPEN,
      state: failedActionState({
        formError: getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message,
        kind: ErrorKind.PERMISSION_DENIED,
      }),
    },
  },
  play: focusFailure,
};

/** 応答が返らず、空になったか分からない状態。見出しは失敗と言い切らない。 */
export const OutcomeUnknown: Story = {
  args: {
    clearing: {
      ...OPEN,
      state: withOpenSubmission(UNAVAILABLE, CART_TARGET),
    },
  },
  play: focusFailure,
};
