import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { type ComponentType, type ReactElement, useCallback, useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";

import { AdminShell } from "@/components/shell/admin-shell/admin-shell";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import { withOpenSubmission } from "@/model/open-submission.fixture";
import type { PurchaseDispatchGroup } from "@/model/purchase/purchase";

import { SHIPMENT_FORM_NAMES } from "./form-names";
import type { ShipmentAction, ShipmentCounts, ShipmentState } from "./form-state";
import {
  DISPATCH_GROUPS,
  MULTI_PURCHASE_GROUP,
  SHIPPED_PURCHASES,
  SINGLE_PURCHASE_GROUP,
  shipEverything,
  shipmentCounts,
} from "./shipments.fixture";
import { ShipmentResults, useShipmentResults } from "./ui/shipment-results/shipment-results";
import { ShipmentQueueView, type ShipmentQueueViewProps } from "./view";

const NAV_GROUPS = [
  { label: "集計", items: [{ href: "/admin", label: "ダッシュボード" }] },
  { label: "商品", items: [{ href: "/admin/products", label: "商品一覧管理" }] },
  { label: "注文", items: [{ href: "/admin/shipments", label: "発送" }] },
  { label: "利用者", items: [{ href: "/admin/users", label: "利用者一覧" }] },
];

/** route と同じ器で包む。 */
function withAdminFrame(Story: () => ReactElement) {
  return (
    <div className="flex min-h-screen flex-col">
      <AdminShell
        breadcrumb={null}
        consoleName="管理"
        homeHref="/admin"
        navGroups={NAV_GROUPS}
        siteHref="/"
        siteName="nextjs-boilerplate"
      >
        <ContentContainer className="py-8">
          <PageHeader>
            <div>
              <PageHeaderTitle>発送</PageHeaderTitle>
              <PageHeaderDescription>
                支払いを終えてまだ発送していない注文を便ごとに確認し、発送済みの注文を配達済みにします。
              </PageHeaderDescription>
            </div>
          </PageHeader>
          <Story />
        </ContentContainer>
      </AdminShell>
    </div>
  );
}

/** 発送の結果の持ち主で囲む。 */
function withResults(Story: ComponentType) {
  return (
    <ShipmentResults>
      <Story />
    </ShipmentResults>
  );
}

const meta = {
  title: "Page/Admin/Shipments",
  component: ShipmentQueueView,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component: [
          "支払いを終えてまだ発送していない注文を、**まとめて発送してよい便ごと**に並べます。",
          "便の分け方も並び順も契約が決めており、画面は並べ直しません。",
          "その下に、発送済みで配達の確認を待っている注文を並べます。",
        ].join(""),
      },
    },
  },
  args: {
    shipAction: fn<ShipmentAction>(shipEverything),
    deliverAction: fn(async () =>
      succeededActionState({ purchaseCode: "0195f0c2-0000-7000-9000-000000000011" }),
    ),
  },
  decorators: [withResults, withAdminFrame],
} satisfies Meta<typeof ShipmentQueueView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 既定。3 件たまった便と 1 件だけの便が並び、その下に配達待ちが続く。 */
export const Default: Story = {
  args: { groups: DISPATCH_GROUPS, shipped: SHIPPED_PURCHASES },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** スマホ幅。便が縦に積まれ、注文番号が折り返す。 */
export const Mobile: Story = {
  args: Default.args,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 発送を待つ注文が無く、配達待ちだけが残っている状態。 */
export const ShippedOnly: Story = {
  args: { groups: [], shipped: SHIPPED_PURCHASES },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** どちらも無い状態。 */
export const Empty: Story = {
  args: { groups: [], shipped: [] },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/**
 * 発送の応答が返ると、送った便を一覧から除く画面。
 *
 * @remarks
 * 出ている結果が増えるたびに中身を作り直します。描いた後に押し下げたカードは、初めからその位置に
 * 描いたカードと文字の位置が揃わないことがあるためです。
 */
function DepartingQueue({ groups, shipAction, ...props }: ShipmentQueueViewProps) {
  const { latest } = useShipmentResults();
  const [left, setLeft] = useState<readonly string[]>([]);
  const shown = latest.filter(({ userId }) => left.includes(userId)).map(({ userId }) => userId);
  const shipAndLeave = useCallback(
    async (previous: ShipmentState, formData: FormData) => {
      const result = await shipAction(previous, formData);
      const codes = formData.getAll(SHIPMENT_FORM_NAMES.purchaseCode);
      const sent = groups.filter(({ purchases }) =>
        purchases.some(({ code }) => codes.includes(code)),
      );

      setLeft((others) => [...others, ...sent.map(({ userId }) => userId)]);

      return result;
    },
    [groups, shipAction],
  );

  return (
    <ShipmentQueueView
      key={shown.join()}
      {...props}
      groups={groups.filter(({ userId }) => !left.includes(userId))}
      shipAction={shipAndLeave}
    />
  );
}

/** 3 件の便は途中で止まり、1 件の便は結果が分からない、発送の送信先。 */
function stopOrLose(_previous: ShipmentState, formData: FormData): Promise<ShipmentState> {
  const codes = formData.getAll(SHIPMENT_FORM_NAMES.purchaseCode).map(String);
  const [first = ""] = codes;

  if (codes.length > 1) {
    return Promise.resolve({
      ...failedActionState<ShipmentCounts>({
        formError: getDefaultErrorMeta(ErrorKind.NOT_FOUND).message,
        kind: ErrorKind.NOT_FOUND,
      }),
      counts: shipmentCounts({ shipped: 1, refused: 1, unsent: 1 }),
      handledCodes: codes.slice(0, 2),
    });
  }

  const lost = failedActionState<ShipmentCounts>({
    formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
    kind: ErrorKind.UNAVAILABLE,
  });

  return Promise.resolve({
    ...withOpenSubmission(lost, first, ""),
    counts: shipmentCounts({ unknown: 1 }),
    handledCodes: codes,
  });
}

/** 便の結果が一覧の上に出て、注文の行と操作が消えるまで待つ。 */
async function waitForDeparture(
  canvasElement: HTMLElement,
  { userId, purchases }: PurchaseDispatchGroup,
) {
  const canvas = within(canvasElement);
  const region = await canvas.findByRole("region", { name: new RegExp(userId) });

  await expect(
    within(region).getByText(/^この便の注文は、発送待ちの一覧にもうありません。/),
  ).toBeVisible();

  await expect(within(region).queryByRole("button")).toBeNull();
  await expect(purchases.filter(({ code }) => canvas.queryByText(code) !== null)).toEqual([]);
}

/** 3 件の便をまとめて発送し、便が消えて結果が一覧の上に出るまで待つ。 */
async function stopMidway(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);

  await userEvent.click(await canvas.findByRole("button", { name: "この便をまとめて発送" }));
  await waitForDeparture(canvasElement, MULTI_PURCHASE_GROUP);
}

/** 1 件の便を発送し、便が消えて結果が一覧の上に出るまで待つ。 */
async function loseOutcome(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);

  await userEvent.click(await canvas.findByRole("button", { name: "発送する" }));
  await waitForDeparture(canvasElement, SINGLE_PURCHASE_GROUP);
}

/** 途中で止まり、便が一覧から消えた状態。通らなかった注文と、送っていない注文が残っていた。 */
export const DepartedStopped: Story = {
  args: { groups: DISPATCH_GROUPS, shipped: SHIPPED_PURCHASES, shipAction: fn(stopOrLose) },
  render: (args) => <DepartingQueue {...args} />,
  globals: { viewport: { value: "desktop", isRotated: false } },
  play: ({ canvasElement }) => stopMidway(canvasElement),
};

/** 結果が分からないまま、便が一覧から消えた状態。 */
export const DepartedUnknown: Story = {
  args: { ...DepartedStopped.args, groups: [SINGLE_PURCHASE_GROUP] },
  render: DepartedStopped.render,
  globals: DepartedStopped.globals,
  play: ({ canvasElement }) => loseOutcome(canvasElement),
};

/** 2 つの便が続けて消えた状態。後から届いた結果が上に出る。 */
export const DepartedSeveral: Story = {
  args: DepartedStopped.args,
  render: DepartedStopped.render,
  globals: DepartedStopped.globals,
  play: async ({ canvasElement }) => {
    await stopMidway(canvasElement);
    await loseOutcome(canvasElement);

    const [latest, earlier] = within(canvasElement).getAllByRole("region", { name: /^宛先/ });
    await expect(latest).toHaveAccessibleName(new RegExp(SINGLE_PURCHASE_GROUP.userId));
    await expect(earlier).toHaveAccessibleName(new RegExp(MULTI_PURCHASE_GROUP.userId));
  },
};

/** 消えた便の結果が残り、並べるものは無い状態。 */
export const DepartedNothingLeft: Story = {
  args: { ...DepartedUnknown.args, shipped: [] },
  render: DepartedStopped.render,
  globals: DepartedStopped.globals,
  play: async ({ canvasElement }) => {
    await loseOutcome(canvasElement);
    await expect(
      within(canvasElement).getByText("発送を待っている注文はありません。"),
    ).toBeVisible();
  },
};

/** スマホ幅で、途中で止まった便が一覧から消えた状態。 */
export const DepartedStoppedMobile: Story = {
  args: DepartedStopped.args,
  render: DepartedStopped.render,
  globals: { viewport: { value: "mobile2", isRotated: false } },
  play: DepartedStopped.play,
};
