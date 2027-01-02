import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn, mocked, screen, userEvent, within } from "storybook/test";

import { withOpenSubmission } from "@/model/open-submission.fixture";
import { useCartStore } from "@/stores/cart-store";
import { CART, CART_WITH_ISSUES, EARPHONE_LINE, EMPTY_CART } from "../../cart.fixture";
import { addToCartAction } from "../../facade/add-to-cart/add-to-cart";
import { failedAddition } from "../../facade/add-to-cart/add-to-cart.fixture";
import { AddToCartButton } from "../../facade/add-to-cart/add-to-cart-button";
import { AddToCartMemoryProvider } from "../../facade/add-to-cart/add-to-cart-memory";
import { ADD_TO_CART_OPEN_MESSAGE, type AddToCartState } from "../../facade/add-to-cart/form-state";
import { CartHeaderToggle } from "../header-toggle/header-toggle";
import { CartHeaderDrawer } from "./header-drawer";

/** 中身を見たいという要求を、story の初期状態として指定する。 */
function seedOpen(isOpen: boolean) {
  useCartStore.setState({ isOpen });
}

const meta = {
  title: "Features/Cart/HeaderDrawer",
  component: CartHeaderDrawer,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 640 },
      description: {
        component: [
          "脇に常設できない幅での、カートの中身です。開くボタンは持たず、ここでは入口（`Features/Cart/HeaderToggle`）と並べて見せます。",
          "**引き出す操作は押下だけ**で、画面端からの swipe は持ちません —— browser の戻る操作と競合するためです。",
          "開閉は `stores` の要求に従います。",
        ].join(""),
      },
    },
  },
  args: { cart: CART, onReady: fn() },
  render: (args) => (
    <>
      <CartHeaderToggle count={args.cart.lines.length} opensDialog={true} />
      <CartHeaderDrawer {...args} />
    </>
  ),
  globals: { viewport: { value: "mobile2", isRotated: false } },
  decorators: [
    (Story) => {
      seedOpen(false);

      return <Story />;
    },
  ],
} satisfies Meta<typeof CartHeaderDrawer>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 閉じている状態。header に出ているのは点数付きの入口だけ。 */
export const Closed: Story = {};

/** 開いた状態。背面は半透明で覆われ、背面の押下と「閉じる」のどちらでも閉じる。 */
export const Open: Story = {
  decorators: [
    (Story) => {
      seedOpen(true);

      return <Story />;
    },
  ],
};

/** 買えない明細が混ざった状態で開いたところ。事情は行の中に出る。 */
export const OpenWithIssues: Story = {
  args: { cart: CART_WITH_ISSUES },
  decorators: [
    (Story) => {
      seedOpen(true);

      return <Story />;
    },
  ],
};

/** 空のカートで開いた状態。点数の代わりに、入っていないことを書く。 */
export const OpenEmpty: Story = {
  args: { cart: EMPTY_CART },
  decorators: [
    (Story) => {
      seedOpen(true);

      return <Story />;
    },
  ],
};

/** 応答が届くまでの時間。引き出しが開ききってから届く長さにする。 */
const LATE_ANSWER_MS = 1500;

/** 遅れて返す。 */
function answerLate(state: AddToCartState) {
  mocked(addToCartAction).mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve(state), LATE_ANSWER_MS)),
  );
}

/** 商品の画面のボタンを添える。押すと引き出しが開く。 */
const withProduct: Story["decorators"] = [
  (Story) => (
    <AddToCartMemoryProvider>
      <div className="space-y-2 p-4">
        <p>{EARPHONE_LINE.name}</p>
        <AddToCartButton
          productId={EARPHONE_LINE.productId}
          productName={EARPHONE_LINE.name}
          stockQuantity={12}
        />
      </div>
      <Story />
    </AddToCartMemoryProvider>
  ),
];

/** 商品のボタンを押し、引き出しの中に知らせが出るのを待つ。 */
async function addAndWait(canvasElement: HTMLElement, title: string) {
  await userEvent.click(within(canvasElement).getByRole("button", { name: /^カートに追加/ }));
  const drawer = await screen.findByRole("dialog", { name: "カート" });
  await within(drawer).findByText(title, {}, { timeout: LATE_ANSWER_MS * 4 });
}

/** 商品をカートに入れようとして引き出しが開き、その後で断られた状態。閉じると、理由はボタンの下に残る。 */
export const OpenWithAddFailure: Story = {
  decorators: withProduct,
  beforeEach: () => answerLate(failedAddition("この商品は追加できません。")),
  play: ({ canvasElement }) =>
    addAndWait(canvasElement, `${EARPHONE_LINE.name} をカートに追加できませんでした`),
};

/** 引き出しが開いた後に応答が途切れ、入ったか分からない状態。確かめる明細が、同じ面のすぐ下に並ぶ。 */
export const OpenWithAddUnknown: Story = {
  decorators: withProduct,
  beforeEach: () =>
    answerLate(
      withOpenSubmission(failedAddition(ADD_TO_CART_OPEN_MESSAGE), EARPHONE_LINE.productId),
    ),
  play: ({ canvasElement }) =>
    addAndWait(canvasElement, `${EARPHONE_LINE.name} をカートに追加した結果を確認できませんでした`),
};
