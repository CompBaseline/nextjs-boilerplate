import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useCallback, useState } from "react";
import { mocked, userEvent, within } from "storybook/test";

import { Button } from "@/components/design-system/action/button/button";
import { failedActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { EARPHONE_LINE, INSUFFICIENT_LINE } from "../../cart.fixture";
import { addToCartAction } from "./add-to-cart";
import { AddToCartButton } from "./add-to-cart-button";
import { AddToCartFailures } from "./add-to-cart-failures";
import { ADD_TO_CART_OPEN_MESSAGE, type AddToCartState } from "./form-state";

/** 応答が届くまでの時間。条件を変える操作が間に合う長さにする。 */
const LATE_ANSWER_MS = 4000;

/** 届くのを待つ上限。 */
const LATE_ANSWER_TIMEOUT_MS = LATE_ANSWER_MS * 2;

/** 一覧に並べる商品。 */
const PRODUCTS = [
  { id: EARPHONE_LINE.productId, name: EARPHONE_LINE.name },
  { id: INSUFFICIENT_LINE.productId, name: INSUFFICIENT_LINE.name },
];

/** 条件を変えると、一覧だけを作り直す。 */
function FilteredList() {
  const [place, setPlace] = useState(1);
  const changePlace = useCallback(() => setPlace((current) => current + 1), []);

  return (
    <div className="space-y-4">
      <Button onClick={changePlace} variant="outline">
        条件を変える（いま {place} 個目の条件）
      </Button>
      <AddToCartFailures place={String(place)}>
        <ul className="space-y-4" key={place}>
          {PRODUCTS.map(({ id, name }) => (
            <li className="space-y-2" key={id}>
              <p>{name}</p>
              <AddToCartButton
                placement="list"
                productId={id}
                productName={name}
                stockQuantity={12}
              />
            </li>
          ))}
        </ul>
      </AddToCartFailures>
    </div>
  );
}

const meta = {
  title: "Features/Cart/AddToCartFailures",
  component: AddToCartFailures,
  parameters: {
    layout: "padded",
    docs: {
      story: { inline: false, iframeHeight: 420 },
      description: {
        component: [
          "一覧に置いた「カートに追加」の失敗のうち、行の中に出せなかったものを一覧の上に出します。",
          "**一覧が替わらなければ、失敗は今までどおり行の中に出ます。** 替わった後に届いた失敗だけが、商品名とともにここへ出ます。",
        ].join(""),
      },
    },
  },
  args: { place: "1", children: null },
  render: () => <FilteredList />,
} satisfies Meta<typeof AddToCartFailures>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 商品のボタンを押す。 */
async function addFirst(canvasElement: HTMLElement) {
  const [first] = within(canvasElement).getAllByRole("button", { name: /^カートに追加/ });

  if (first !== undefined) await userEvent.click(first);
}

/** 遅れて返す。 */
function answerLate(state: AddToCartState) {
  mocked(addToCartAction).mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve(state), LATE_ANSWER_MS)),
  );
}

/** 送った後に条件を変え、その後で失敗が届いた状態。もう一度変えると下げる。 */
export const LateFailureAfterMoving: Story = {
  beforeEach: () => answerLate(failedActionState({ formError: "この商品は追加できません。" })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await addFirst(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /条件を変える/ }));
    await canvas.findByText(
      "ワイヤレスイヤホン をカートに追加できませんでした",
      {},
      { timeout: LATE_ANSWER_TIMEOUT_MS },
    );
  },
};

/** 送った後に条件を変え、入ったか分からない失敗が届いた状態。 */
export const LateUnknownAfterMoving: Story = {
  beforeEach: () =>
    answerLate(
      withOpenSubmission(
        failedActionState({ formError: ADD_TO_CART_OPEN_MESSAGE }),
        EARPHONE_LINE.productId,
        "",
      ),
    ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await addFirst(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /条件を変える/ }));
    await canvas.findByText(
      "ワイヤレスイヤホン をカートに追加した結果を確認できませんでした",
      {},
      { timeout: LATE_ANSWER_TIMEOUT_MS },
    );
  },
};
