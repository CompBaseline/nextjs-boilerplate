import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";

import { AdminScreenError } from "./error-state";

/** story では再取得の中身を持たない。押せることだけを見せる。 */
const noop = () => {};

/** 境界が組んだ失敗。 */
const FAILURE = {
  kind: "server",
  message: getDefaultErrorMeta(ErrorKind.INTERNAL).message,
  retryable: true,
} as const;

const meta = {
  title: "Features/Admin/ErrorState",
  component: AdminScreenError,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "管理側の画面の取得に失敗したときの表示です。",
          "**どの画面が落ちたかを言いません。** 使うのは `/admin` に 1 枚だけ置かれた error 境界で、",
          "そこには落ちた画面の区別が届かないためです。",
          "見出しで対象を名指しする `Features/Products/List/ErrorState` とは、その点で使い分けます。",
        ].join(""),
      },
    },
  },
  args: { error: FAILURE, onRetry: noop },
} satisfies Meta<typeof AdminScreenError>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 既定。境界が渡す正規化済みの文言と再試行だけを出し、生のエラーは見せない。 */
export const Default: Story = {};

/** リクエスト ID がある場合。サーバ側のログと突き合わせる手掛かりとして添える。 */
export const WithRequestId: Story = {
  args: { error: { ...FAILURE, requestId: "2741564515" } },
};

/** 再試行を押して、取り直しを待っている状態。もう一度は押せない。 */
export const RetryPending: Story = {
  args: { ...WithRequestId.args, retryPending: true },
};

/** 画面と配信の版が揃っていない失敗。見出しは失敗を言わず、読み込み直しへ誘導する。 */
export const Stale: Story = {
  args: {
    error: {
      kind: "stale",
      message: "表示していた内容が新しくなりました。読み込み直してから、もう一度お試しください。",
      retryable: true,
    },
  },
};
