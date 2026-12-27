import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ReactElement } from "react";

import { FILTER_KEY, type ProductListSelection } from "../../../facade/list-url/list-url";
import { ProductFilterDraftProvider } from "../../filter-draft";
import { ProductActiveFilters } from "./active-filters";

/**
 * 下書きの供給で包む。外した先を、一覧へ反映しようとしている条件から作るためである。
 *
 * @param Story - 包んで描画する story 本体。
 * @param context - story の実行文脈。`args.selection` を供給の初期値にする。
 */
function withDraft(
  Story: () => ReactElement,
  context: { args: { selection: ProductListSelection } },
) {
  return (
    <ProductFilterDraftProvider selection={context.args.selection}>
      {Story()}
    </ProductFilterDraftProvider>
  );
}

const meta = {
  title: "Features/Products/List/ActiveFilters",
  component: ProductActiveFilters,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "いま一覧に効いている条件と、外す操作の並びです。**canvas では遷移しません。** 応答を待つあいだに続けて外しても、先の変更は残ります。",
      },
    },
  },
  args: {
    categories: [
      { value: "10", label: "オーディオ" },
      { value: "20", label: "ウェアラブル" },
    ],
    selection: {},
  },
  decorators: [withDraft],
} satisfies Meta<typeof ProductActiveFilters>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 条件が 1 件。まとめて外す操作は出さない。 */
export const Single: Story = {
  args: { selection: { [FILTER_KEY.CATEGORY]: ["10"] } },
};

/** 条件が 2 件以上。まとめて外す操作を添える。 */
export const Several: Story = {
  args: {
    selection: {
      [FILTER_KEY.CATEGORY]: ["10", "20"],
      [FILTER_KEY.MIN_PRICE]: "25",
      [FILTER_KEY.KEYWORD]: "イヤホン",
    },
  },
};
