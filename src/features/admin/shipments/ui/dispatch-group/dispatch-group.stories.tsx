import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import {
  SHIPMENT_CONFLICT_MESSAGE,
  type ShipmentAction,
  type ShipmentCounts,
  type ShipmentState,
  shipmentSummary,
} from "../../form-state";
import {
  MULTI_PURCHASE_GROUP,
  SINGLE_PURCHASE_GROUP,
  shipEverything,
  shipmentCounts,
} from "../../shipments.fixture";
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
  args: { shipAction: fn<ShipmentAction>(shipEverything) },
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
    shipAction: fn<ShipmentAction>(() => Promise.withResolvers<ShipmentState>().promise),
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
    shipAction: fn<ShipmentAction>(() => Promise.withResolvers<ShipmentState>().promise),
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
    shipAction: fn<ShipmentAction>(() =>
      Promise.resolve(succeededActionState(shipmentCounts({ shipped: 3 }))),
    ),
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
    shipAction: fn<ShipmentAction>(() =>
      Promise.resolve(succeededActionState(shipmentCounts({ shipped: 2, refused: 1 }))),
    ),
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
    shipAction: fn<ShipmentAction>(() =>
      Promise.resolve(failedActionState<ShipmentCounts>({ formError: SHIPMENT_CONFLICT_MESSAGE })),
    ),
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
    shipAction: fn<ShipmentAction>(() => {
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

/** 最後まで送り、一部の結果が分からない状態。 */
export const PartiallyUnknown: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn<ShipmentAction>(() =>
      Promise.resolve(succeededActionState(shipmentCounts({ shipped: 1, refused: 1, unknown: 1 }))),
    ),
  },
  play: async ({ canvasElement }) => {
    await shipAll(
      canvasElement,
      "1 件を発送しました。1 件はいまの状況では発送できませんでした。1 件は結果を確認できませんでした。一覧で確かめてください。",
    );
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 最後まで送り、1 件も通らず、結果の分からない注文がある状態。 */
export const NoneShippedWithUnknown: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: fn<ShipmentAction>(() => {
      const codes = MULTI_PURCHASE_GROUP.purchases.map(({ code }) => code);
      const counts = shipmentCounts({ refused: 2, unknown: 1 });
      const failed = failedActionState<ShipmentCounts>({
        formError: shipmentSummary(counts),
        kind: ErrorKind.CONFLICT,
      });

      return Promise.resolve({
        ...withOpenSubmission(failed, codes[0] ?? "", ""),
        counts,
        handledCodes: codes,
      });
    }),
  },
  play: async ({ canvasElement }) => {
    await shipAll(canvasElement, shipmentSummary(shipmentCounts({ refused: 2, unknown: 1 })));
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/**
 * 1 件以上通った後に止まった結果を返す送信先を作る。
 *
 * @param kind - 止まった理由の分類
 * @param counts - 結果ごとの件数
 * @returns 止まった結果を返す送信先
 */
function stopping(kind: ErrorKind, counts: ShipmentCounts) {
  return fn<ShipmentAction>(() =>
    Promise.resolve({
      ...failedActionState<ShipmentCounts>({ formError: getDefaultErrorMeta(kind).message, kind }),
      counts,
    }),
  );
}

/** 応答が届かずに途中で止まった状態。発送した・分からない・送っていないがそろう。 */
export const StoppedMidway: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: stopping(
      ErrorKind.UNAVAILABLE,
      shipmentCounts({ shipped: 1, unknown: 1, unsent: 1 }),
    ),
  },
  play: async ({ canvasElement }) => {
    await shipAll(
      canvasElement,
      shipmentSummary(shipmentCounts({ shipped: 1, unknown: 1, unsent: 1 })),
    );
    await expect(
      within(canvasElement).getByText(getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message),
    ).toBeVisible();
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 権限が無くて途中で止まった状態。断られた注文は、通らなかった件数に入る。 */
export const StoppedByPermission: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: stopping(
      ErrorKind.PERMISSION_DENIED,
      shipmentCounts({ shipped: 1, refused: 1, unsent: 1 }),
    ),
  },
  play: async ({ canvasElement }) => {
    await shipAll(
      canvasElement,
      shipmentSummary(shipmentCounts({ shipped: 1, refused: 1, unsent: 1 })),
    );
    await expect(
      within(canvasElement).getByText(getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message),
    ).toBeVisible();
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};

/** 権限が無くて途中で止まり、残りの 1 件が前の送信から分からないままの状態。 */
export const StoppedWithEarlierUnknown: Story = {
  args: {
    group: MULTI_PURCHASE_GROUP,
    shipAction: stopping(
      ErrorKind.PERMISSION_DENIED,
      shipmentCounts({ shipped: 1, refused: 1, unknown: 1 }),
    ),
  },
  play: async ({ canvasElement }) => {
    await shipAll(
      canvasElement,
      shipmentSummary(shipmentCounts({ shipped: 1, refused: 1, unknown: 1 })),
    );
    await expect(
      within(canvasElement).getByText(getDefaultErrorMeta(ErrorKind.PERMISSION_DENIED).message),
    ).toBeVisible();
    within(canvasElement).getByRole("button", { name: "この便をまとめて発送" }).focus();
  },
};
