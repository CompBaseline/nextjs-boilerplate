import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";

import { CART, EMPTY_CART } from "../../cart.fixture";
import { CART_ROW_OPERATION } from "../../row-operation";
import { CartView } from "../../view";
import { CartMissingRowError } from "./row-results";

const meta = {
  title: "Features/Cart/MissingRowError",
  component: CartMissingRowError,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component: [
          "操作した行がもう無いときに、失敗した理由をカートの本文の上に出します。",
          "行があるときは何も出しません —— 理由は行の操作の隣に出ます。",
        ].join(""),
      },
    },
  },
  args: {
    title: CART_ROW_OPERATION.remove.failureTitle,
    presentProductIds: [],
    state: {
      ...failedActionState({
        formError: getDefaultErrorMeta(ErrorKind.VIEWER_CHANGED).message,
        kind: ErrorKind.VIEWER_CHANGED,
      }),
      productId: "missing-product",
    },
  },
} satisfies Meta<typeof CartMissingRowError>;

export default meta;
type Story = StoryObj<typeof meta>;

/** いまのカートが空の場合。 */
export const EmptyCart: Story = {
  render: (args) => (
    <>
      <CartMissingRowError {...args} />
      <CartView cart={EMPTY_CART} />
    </>
  ),
};

/** いまのカートに、別の商品だけが入っている場合。 */
export const OtherRows: Story = {
  args: { presentProductIds: CART.lines.map((line) => line.productId) },
  render: (args) => (
    <>
      <CartMissingRowError {...args} />
      <CartView cart={CART} />
    </>
  ),
};
