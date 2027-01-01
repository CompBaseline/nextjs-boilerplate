import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { LoadEarlier } from "./load-earlier";

const meta = {
  title: "Navigation/LoadEarlier",
  component: LoadEarlier,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "最新の分から開く一覧の先頭に置く、以前の分を読み込む操作です。",
          "**自動では読みません。** 先頭に着くたびに読むと、読んでいる位置の上で一覧が伸び続けます。",
        ].join(""),
      },
    },
  },
  args: {
    label: "以前の記録を読む",
    loadingLabel: "以前の記録を読み込んでいます",
    failureMessage: "以前の記録を読み込めませんでした。",
    state: { status: "idle", onLoad: () => {} },
  },
} satisfies Meta<typeof LoadEarlier>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 以前の分が残っている状態。 */
export const Idle: Story = {};

/** 読み込んでいる最中。操作の大きさは変わらない。 */
export const Loading: Story = { args: { state: { status: "loading", onLoad: () => {} } } };

/** 読み込みに失敗した状態。同じ操作でやり直せる。 */
export const Failed: Story = { args: { state: { status: "failed", onLoad: () => {} } } };

/** 押し直しても読めない状態。代わりに何をすればよいかを文で伝える。 */
export const Stopped: Story = {
  args: { state: { status: "stopped", message: "画面を読み込み直してください。" } },
};

/** 最初まで読み終えた状態。何も描かない。 */
export const Exhausted: Story = { args: { state: { status: "exhausted" } } };
