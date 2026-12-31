import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { mocked, userEvent, within } from "storybook/test";

import { failedActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { EARPHONE_LINE } from "../../cart.fixture";
import { addToCartAction } from "./add-to-cart";
import { AddToCartButton } from "./add-to-cart-button";
import { ADD_TO_CART_OPEN_MESSAGE } from "./form-state";

const meta = {
  title: "Features/Cart/AddToCartButton",
  component: AddToCartButton,
  parameters: {
    layout: "centered",
    docs: {
      story: { inline: false, iframeHeight: 240 },
      description: {
        component: [
          "商品をカートへ入れる操作です。**カートの中身はバックエンドが持ち**、入った結果は同じ往復で描き直される脇の領域と header の点数に現れます。",
          "**押した時点でカートを開きます** —— 結果を待つと、往復のあいだ何も起きていないように見えます。",
          "在庫が無い商品は押せません。",
        ].join(""),
      },
    },
  },
  args: {
    productId: EARPHONE_LINE.productId,
    productName: "ワイヤレスイヤホン",
    stockQuantity: 12,
  },
} satisfies Meta<typeof AddToCartButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 詳細の画面での姿。主操作として幅を占め、大きく出す。 */
export const Detail: Story = {};

/** 一覧の 1 件ぶんの枠での姿。他の情報と並ぶため内容の幅に収める。 */
export const List: Story = {
  args: { placement: "list" },
};

/** 在庫が無い商品。押せない。 */
export const OutOfStock: Story = {
  args: { stockQuantity: 0 },
};

/** 入ったか分からない場合の答え。 */
const openOutcome = () => {
  mocked(addToCartAction).mockResolvedValue(
    withOpenSubmission(
      failedActionState({ formError: ADD_TO_CART_OPEN_MESSAGE }),
      EARPHONE_LINE.productId,
      "",
    ),
  );
};

/** ボタンを押し、結果が分からない見出しを待つ。 */
async function addAndWait(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);

  await userEvent.click(canvas.getByRole("button", { name: /カートに追加/ }));
  await canvas.findByText("結果を確認できませんでした");
  canvas.getByRole("button", { name: /カートに追加/ }).focus();
}

/**
 * 応答が返らず、入ったか分からない状態。見出しは失敗と言い切らず、確かめる場所を案内する。
 *
 * @remarks
 * 送信先は Server Action で、カタログでは差し替えてあります。失敗は props では作れないため、
 * 戻り値の側から作ります。
 */
export const Failed: Story = {
  beforeEach: openOutcome,
  play: ({ canvasElement }) => addAndWait(canvasElement),
};

/** 一覧の 1 件ぶんの枠で、入ったか分からない状態。文が枠の幅で折り返す。 */
export const ListOutcomeOpen: Story = {
  args: { placement: "list" },
  beforeEach: openOutcome,
  play: ({ canvasElement }) => addAndWait(canvasElement),
};
