import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";

import { ViewerNotice } from "./viewer-notice";

const meta = {
  title: "Feedback/ViewerNotice",
  component: ViewerNotice,
  parameters: {
    docs: {
      description: {
        component:
          "人ごとの中身を外した後に、何が起きたかと、次にすることを 1 つだけ伝える。画面のいちばん上に 1 つだけ置く。送信の失敗を伝えるときは FormFeedback を使う。",
      },
    },
  },
  args: { reason: "changed", signInHref: "#", onReload: fn() },
} satisfies Meta<typeof ViewerNotice>;

export default meta;

type Story = StoryObj<typeof meta>;

/** ログインしている人が変わった。 */
export const Changed: Story = {};

/** ログアウトしたか、ログインが切れた。 */
export const SignedOut: Story = { args: { reason: "signed-out" } };

/** 同じ人だが、画面を開いたときの立場ではなくなった。 */
export const Lapsed: Story = { args: { reason: "lapsed" } };

/** 待つ間に確かめられなかった。 */
export const Unconfirmed: Story = { args: { reason: "unconfirmed" } };
