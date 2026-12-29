import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import { SHIPMENT_CONFLICT_MESSAGE, type ShipmentState } from "../../form-state";
import { MULTI_PURCHASE_GROUP, SINGLE_PURCHASE_GROUP } from "../../shipments.fixture";
import { DispatchGroupCard } from "./dispatch-group";

const meta = {
  title: "Features/Admin/Shipments/DispatchGroupCard",
  component: DispatchGroupCard,
  parameters: {
    docs: {
      description: {
        component: [
          "まとめて発送してよい 1 組です。**契約の発送は購入 1 件ずつ**なので、",
          "まとめる側は同じ送信に注文を並べて送ります。",
        ].join(""),
      },
    },
  },
  args: { shipAction: fn(async () => succeededActionState({ shipped: 1, refused: 0 })) },
} satisfies Meta<typeof DispatchGroupCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 既定。同じ宛先へ 3 件たまっている便。 */
export const Default: Story = {
  args: { group: MULTI_PURCHASE_GROUP },
};

/** 1 件しかない便。まとめる操作は残るが、行の操作と同じ結果になる。 */
export const SinglePurchase: Story = {
  args: { group: SINGLE_PURCHASE_GROUP },
};

/** 送信の結果が出るまで、まとめる操作を押して待つ。 */
async function shipAll(canvasElement: HTMLElement, expected: string) {
  const canvas = within(canvasElement);

  await userEvent.click(canvas.getByRole("button", { name: "この便をまとめて発送" }));
  await expect(await canvas.findByText(expected)).toBeVisible();
}

/** まとめて発送する間。どの行の操作も進行中になり、応答がそろうまで押せない。 */
export const ShippingAll: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(() => Promise.withResolvers<ShipmentState>().promise),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await userEvent.click(canvas.getByRole("button", { name: "この便をまとめて発送" }));
    await expect(await canvas.findAllByRole("button", { name: "発送しています…" })).toHaveLength(
      MULTI_PURCHASE_GROUP.purchases.length,
    );
    await expect(
      canvas.getByRole("button", { name: "この便をまとめて発送しています…" }),
    ).toBeVisible();
    for (const button of canvas.getAllByRole("button")) {
      await expect(button).toHaveAttribute("aria-disabled", "true");
    }
  },
};

/** 1 件を発送する間。残りの行とまとめる操作は押せる。 */
export const ShippingOne: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(() => Promise.withResolvers<ShipmentState>().promise),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first] = canvas.getAllByRole("button", { name: "発送する" });

    if (first === undefined) throw new Error("発送する操作がありません");

    await userEvent.click(first);
    await expect(await canvas.findByRole("button", { name: "発送しています…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    for (const button of canvas.getAllByRole("button", {
      name: /^(発送する|この便をまとめて発送)$/,
    })) {
      await expect(button).toBeEnabled();
      await expect(button).not.toHaveAttribute("aria-disabled");
    }
  },
};

/** 全件が通った後。 */
export const Shipped: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(async () => succeededActionState({ shipped: 3, refused: 0 })),
  },
  play: async ({ canvasElement }) => {
    await shipAll(canvasElement, "3 件を発送しました。");
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 途中まで通った後。通った分と通らなかった分を両方伝える。 */
export const PartiallyShipped: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(async () => succeededActionState({ shipped: 2, refused: 1 })),
  },
  play: async ({ canvasElement }) => {
    await shipAll(canvasElement, "2 件を発送しました。1 件はいまの状況では発送できませんでした。");
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 1 件も通らなかった後。 */
export const Refused: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(async () => failedActionState({ formError: SHIPMENT_CONFLICT_MESSAGE })),
  },
  play: async ({ canvasElement }) => {
    await shipAll(canvasElement, SHIPMENT_CONFLICT_MESSAGE);
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 応答が返らず、発送されたか分からない状態。見出しは失敗と言い切らない。 */
export const OutcomeOpen: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn(() => {
      const codes = MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code);

      return Promise.resolve({
        ...withOpenSubmission(
          failedActionState({
            formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
            kind: ErrorKind.UNAVAILABLE,
          }),
          codes[0] ?? "",
          "",
        ),
        handledCodes: codes,
      });
    }),
  },
  play: async ({ canvasElement }) => {
    await shipAll(canvasElement, "結果を確認できませんでした");
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};
