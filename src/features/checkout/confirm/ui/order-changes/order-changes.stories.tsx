import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { toProductId } from "@/model/product/product";
import { EARPHONE_LINE, INSUFFICIENT_LINE } from "../../../checkout.fixture";
import { OrderChanges } from "./order-changes";

const REMOVED_ID = toProductId("0195f0c2-0000-7000-8000-000000000009");
const ADDED_ID = toProductId("0195f0c2-0000-7000-8000-000000000008");

const meta = {
  title: "Features/Checkout/Confirm/OrderChanges",
  component: OrderChanges,
  parameters: {
    layout: "centered",
    docs: {
      description: {
        component: [
          "画面で見せた内容と、いまのカートとの違いの一覧です。**前と今の値を並べ**、",
          "カートから無くなった商品も名前つきで出します。",
        ].join(""),
      },
    },
  },
  args: {
    changes: [
      {
        kind: "changed",
        productId: EARPHONE_LINE.productId,
        name: EARPHONE_LINE.name,
        before: { unitPrice: "19.99", quantity: 3 },
        after: { unitPrice: "24.99", quantity: 3 },
      },
    ],
    shownNames: new Map([[REMOVED_ID, "ステンレスボトル"]]),
  },
  decorators: [(Story) => <div className="w-72 text-sm">{Story()}</div>],
} satisfies Meta<typeof OrderChanges>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 単価だけが変わった状態。 */
export const Default: Story = {};

/** 違いの種類がすべて並んだ状態。 */
export const AllKinds: Story = {
  args: {
    changes: [
      {
        kind: "changed",
        productId: EARPHONE_LINE.productId,
        name: EARPHONE_LINE.name,
        before: { unitPrice: "19.99", quantity: 3 },
        after: { unitPrice: "24.99", quantity: 2 },
      },
      {
        kind: "added",
        productId: ADDED_ID,
        name: "マグカップ",
        after: { unitPrice: "12.00", quantity: 1 },
      },
      {
        kind: "unavailable",
        productId: INSUFFICIENT_LINE.productId,
        name: INSUFFICIENT_LINE.name,
      },
      { kind: "removed", productId: REMOVED_ID },
    ],
  },
};
