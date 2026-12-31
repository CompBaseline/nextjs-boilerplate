import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import type { ReactElement } from "react";
import { expect, userEvent, within } from "storybook/test";

import { AppShell } from "@/components/shell/app-shell/app-shell";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { ErrorKind } from "@/errors/error-kind";
import { CART } from "@/features/cart/cart.fixture";
import { CartHeaderAction } from "@/features/cart/ui/header-action/header-action";
import { CartPanel } from "@/features/cart/ui/panel/panel";
import { failedActionState } from "@/model/action-state";
import { useCartStore } from "@/stores/cart-store";

import {
  BLOCKED_CART,
  CART_COUPONS,
  EMPTY_CART,
  LONG_CART,
  ORDERABLE_CART,
  PARTIALLY_ORDERABLE_CART,
  PROFILE,
  SUBTOTAL_REFERENCE,
} from "../checkout.fixture";
import { COUPON_ID_FIELD } from "../form-fields";
import type { PlaceOrderFormState } from "../form-state";
import { OrderStage, placeOrderAnswer, refetchedFailure } from "../order-stage.fixture";
import { usePlaceOrderSubmission } from "./ui/place-order-submission/place-order-submission";
import { CheckoutConfirmView, type CheckoutConfirmViewProps } from "./view";

const NAV_ITEMS = [
  { href: "/products", label: "商品" },
  { href: "/mypage", label: "マイページ" },
];

/**
 * route と同じ器で包む。
 *
 * @remarks
 * `(shop)/layout.tsx` が置く shell と `page.tsx` が置く読み幅を再現し、画面がどう収まるかを
 * 取得なしで確かめられるようにします。脇のカートは閉じた状態にします。開いたままだと本文の幅が
 * 変わり、この画面が確かめたい 2 列の収まりと重なります。
 */
function withPageFrame(Story: () => ReactElement) {
  useCartStore.setState({ isOpen: false });

  return (
    <div className="flex min-h-screen flex-col">
      <AppShell
        footer={<p>Next.js / React のプレゼンテーション層 boilerplate です。</p>}
        headerActions={<CartHeaderAction cart={CART} />}
        navItems={NAV_ITEMS}
        sidebar={<CartPanel cart={CART} />}
        siteName="nextjs-boilerplate"
      >
        <ContentContainer className="py-8">
          <OrderStage>
            <Story />
          </OrderStage>
        </ContentContainer>
      </AppShell>
    </div>
  );
}

/** 確定が止まるか拒まれた後の取り直しを再現する。カートと、渡されたときはクーポンの候補も替える。 */
function RefetchedView({
  refetched,
  refetchedCoupons,
  ...props
}: CheckoutConfirmViewProps & {
  refetched: CheckoutConfirmViewProps["cart"];
  refetchedCoupons?: CheckoutConfirmViewProps["coupons"];
}) {
  const { recheck } = usePlaceOrderSubmission();

  return recheck !== null ? (
    <CheckoutConfirmView
      {...props}
      cart={refetched}
      coupons={refetchedCoupons === undefined ? props.coupons : refetchedCoupons}
    />
  ) : (
    <CheckoutConfirmView {...props} />
  );
}

/** 在庫か価格の変化で、確定が拒まれた結果。実際と同じく、呼ぶたびに別のものを返す。 */
function refused(): PlaceOrderFormState {
  return refetchedFailure({
    formError:
      "確定するあいだに在庫か価格が変わりました。内容を確かめてから、もう一度お試しください。",
    kind: ErrorKind.CONFLICT,
  });
}

/** 選んだクーポンを理由に、確定が拒まれた結果。 */
function refusedCoupon(): PlaceOrderFormState {
  return refetchedFailure({
    formError:
      "選んだクーポンを使えなかったため、注文は確定していません。クーポンを選び直してください。",
    fieldErrors: {
      [COUPON_ID_FIELD]: ["このクーポンは使えなくなりました。選び直してください。"],
    },
    kind: ErrorKind.VALIDATION,
  });
}

/** 金額の変わった印が、取り直しで消えたカート。 */
const SETTLED_PRICE_CART: CheckoutConfirmViewProps["cart"] = {
  lines: PARTIALLY_ORDERABLE_CART.lines.map((line) =>
    line.issues.includes("priceIncreased") ? { ...line, issues: [] } : line,
  ),
  subtotalAmount: 30_897,
};

/** 値段の変わっていた明細が、もう一度値上がりしたカート。 */
const REPRICED_CART: CheckoutConfirmViewProps["cart"] = {
  ...PARTIALLY_ORDERABLE_CART,
  lines: PARTIALLY_ORDERABLE_CART.lines.map((line) =>
    line.issues.includes("priceIncreased") ? { ...line, unitPrice: "259.00" } : line,
  ),
};

/** どの明細も在庫が無くなったカート。 */
const SOLD_OUT_CART: CheckoutConfirmViewProps["cart"] = {
  lines: ORDERABLE_CART.lines.map((line) => ({ ...line, issues: ["outOfStock"] })),
  subtotalAmount: 0,
};

/** 画面に出ている側の「注文を確定する」を押す。 */
async function pressConfirm(canvasElement: HTMLElement) {
  const [shown] = within(canvasElement).getAllByRole("button", { name: "注文を確定する" });
  if (shown === undefined) throw new Error("注文を確定する操作が無い");

  await userEvent.click(shown);
}

/** 金額の確かめを開いて「はい」を押し、確定が拒まれて確かめが閉じるまで進める。 */
async function acceptPriceAndGetRefused(canvasElement: HTMLElement) {
  const page = within(canvasElement.ownerDocument.body);

  await pressConfirm(canvasElement);
  await userEvent.click(await page.findByRole("button", { name: "はい" }));
  await within(canvasElement).findAllByText("注文を確定できませんでした");
  await expect(page.queryByRole("alertdialog")).toBeNull();
}

/** 先頭のクーポンを選ぶ。 */
async function chooseFirstCoupon(canvasElement: HTMLElement) {
  const [, first] = await within(canvasElement).findAllByRole("radio");
  if (first === undefined) throw new Error("選べるクーポンが無い");

  await userEvent.click(first);
}

/** 確定を押し、見せた内容との違いで止まったところまで進める。 */
const stopByChanges = {
  beforeEach: () => {
    placeOrderAnswer.mockImplementation(() =>
      Promise.resolve({
        status: "error",
        formError:
          "注文はまだ確定していません。新しい内容を確かめてから、もう一度確定してください。",
        contentChanged: true,
      }),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first] = canvas.getAllByRole("button", { name: "注文を確定する" });
    if (first === undefined) throw new Error("注文を確定する操作が無い");

    await userEvent.click(first);
    await canvas.findAllByText("注文の内容が変わりました");
  },
} satisfies Pick<Story, "beforeEach" | "play">;

const meta = {
  title: "Page/Checkout/Confirm",
  component: CheckoutConfirmView,
  parameters: {
    layout: "fullscreen",
    docs: {
      story: { inline: false, iframeHeight: 900 },
      description: {
        component: [
          "購入確認です。届け先と内容とクーポンを左に積み、集計と確定を右へ置きます。",
          "脇に置けない幅では、集計と確定が画面の下端に固定された帯へ移ります。",
          "**カタログでは購入は実行されません。**",
        ].join(""),
      },
    },
  },
  decorators: [withPageFrame],
} satisfies Meta<typeof CheckoutConfirmView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 既定。PC 幅で内容と集計が横に並ぶ。 */
export const Default: Story = {
  args: {
    cart: ORDERABLE_CART,
    coupons: CART_COUPONS,
    profile: PROFILE,
    reference: SUBTOTAL_REFERENCE,
  },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** タブレット幅。集計が下端の帯へ移る。 */
export const Tablet: Story = {
  args: Default.args,
  globals: { viewport: { value: "tablet", isRotated: false } },
};

/** スマホ幅。内容が縦に積まれ、確定は下端に残る。 */
export const Mobile: Story = {
  args: Default.args,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** 一部の明細が今回の購入から外れる状態。 */
export const WithExcludedLines: Story = {
  args: { ...Default.args, cart: PARTIALLY_ORDERABLE_CART },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 明細が多い状態。10 件までを出し、残りはその場で開く。 */
export const LongOrder: Story = {
  args: { ...Default.args, cart: LONG_CART },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 確定できる明細が 1 つも無い状態。確定を押せない。 */
export const Blocked: Story = {
  args: { ...Default.args, cart: BLOCKED_CART, reference: null },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** カートが空の状態。確かめる内容が無いので、商品を探す導線だけを出す。 */
export const Empty: Story = {
  args: { ...Default.args, cart: EMPTY_CART, reference: null },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 参考換算額を引けなかった状態。円で見る操作が消え、確定は生きている。 */
export const WithoutReference: Story = {
  args: { ...Default.args, reference: null },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 使えるクーポンが無い状態。クーポンの欄ごと置かない。 */
export const WithoutCoupons: Story = {
  args: { ...Default.args, coupons: [] },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 使えるクーポンを読めなかった状態。使わずに注文できることだけを告げ、確定は生きている。 */
export const CouponsUnavailable: Story = {
  args: { ...Default.args, coupons: null },
  globals: { viewport: { value: "desktop", isRotated: false } },
};

/** 確定を押したが、注文を送る前にカートを読めなかった状態。画面は残り、理由は確定の操作の隣に出る。 */
export const UnsentFailure: Story = {
  args: Default.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: () => {
    placeOrderAnswer.mockResolvedValue(
      failedActionState({
        formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
      }),
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [first] = canvas.getAllByRole("button", { name: "注文を確定する" });
    if (first === undefined) throw new Error("注文を確定する操作が無い");

    await userEvent.click(first);
    await canvas.findAllByText("注文を確定できませんでした");
  },
};

/** 確定を押したら、カートの商品がすべて無くなっていた状態。止まった理由を、空であることの上に出す。 */
export const EmptyAfterChange: Story = {
  ...stopByChanges,
  args: Default.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  render: (args) => <RefetchedView {...args} refetched={EMPTY_CART} />,
};

/** 金額を確かめてから確定したが、そのあいだにまた値段が変わって拒まれた状態。確かめは閉じ、理由と違いを画面に出す。 */
export const RefusedAfterPriceCheck: Story = {
  args: { ...Default.args, cart: PARTIALLY_ORDERABLE_CART },
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: () => {
    placeOrderAnswer.mockImplementation(() => Promise.resolve(refused()));
  },
  play: ({ canvasElement }) => acceptPriceAndGetRefused(canvasElement),
  render: (args) => <RefetchedView {...args} refetched={REPRICED_CART} />,
};

/** 金額を確かめてから確定したが、選んだクーポンで拒まれた状態。取り直しで金額の変わった印も消える。 */
export const CouponRefusedAfterPriceCheck: Story = {
  args: RefusedAfterPriceCheck.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: () => {
    placeOrderAnswer.mockImplementation(() => Promise.resolve(refusedCoupon()));
  },
  play: async ({ canvasElement }) => {
    await chooseFirstCoupon(canvasElement);
    await acceptPriceAndGetRefused(canvasElement);
  },
  render: (args) => (
    <RefetchedView
      {...args}
      refetched={SETTLED_PRICE_CART}
      refetchedCoupons={CART_COUPONS.slice(1)}
    />
  ),
};

/** 確定が拒まれた後の取り直しで、選んでいたクーポンが候補から消えた状態。使わない注文になることを、確定の隣に出す。 */
export const CouponDropped: Story = {
  args: Default.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: RefusedAfterPriceCheck.beforeEach,
  play: async ({ canvasElement }) => {
    await chooseFirstCoupon(canvasElement);
    await pressConfirm(canvasElement);
    await within(canvasElement).findAllByText("選んでいたクーポンは外れました。");
  },
  render: (args) => (
    <RefetchedView
      {...args}
      refetched={{
        ...ORDERABLE_CART,
        lines: ORDERABLE_CART.lines.slice(1),
        subtotalAmount: 12_900,
      }}
      refetchedCoupons={CART_COUPONS.slice(1)}
    />
  ),
};

/** スマホ幅で、選んでいたクーポンが候補から消えた状態。 */
export const CouponDroppedOnMobile: Story = {
  ...CouponDropped,
  globals: { viewport: { value: "mobile2", isRotated: false } },
};

/** クーポンが外れた後に、金額の確かめを開いた状態。確かめの中にも、使わない注文になることを出す。 */
export const PriceCheckAfterCouponDropped: Story = {
  args: RefusedAfterPriceCheck.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: RefusedAfterPriceCheck.beforeEach,
  play: async ({ canvasElement }) => {
    await chooseFirstCoupon(canvasElement);
    await acceptPriceAndGetRefused(canvasElement);
    await pressConfirm(canvasElement);

    const dialog = await within(canvasElement.ownerDocument.body).findByRole("alertdialog");
    await within(dialog).findByText("選んでいたクーポンは外れました。");
  },
  render: (args) => (
    <RefetchedView {...args} refetched={REPRICED_CART} refetchedCoupons={CART_COUPONS.slice(1)} />
  ),
};

/** 確定が拒まれた後の取り直しで、買える商品が無くなった状態。もう一度の確定は求めない。 */
export const NothingToOrderAfterRefusal: Story = {
  args: Default.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: RefusedAfterPriceCheck.beforeEach,
  play: async ({ canvasElement }) => {
    await pressConfirm(canvasElement);
    await within(canvasElement).findAllByText(/^購入できる商品がありません。/);
  },
  render: (args) => <RefetchedView {...args} refetched={SOLD_OUT_CART} />,
};

/** 前回の結果が分からないまま送り直し、買える商品も無くなった状態。購入履歴を確かめることだけを案内し、違いも並べる。 */
export const NothingToOrderWhileOutcomeOpen: Story = {
  args: Default.args,
  globals: { viewport: { value: "desktop", isRotated: false } },
  beforeEach: () => {
    placeOrderAnswer
      .mockImplementation(() => Promise.resolve(refused()))
      .mockResolvedValueOnce(
        failedActionState({
          formError: "ただいま処理できません。時間をおいてもう一度お試しください。",
          kind: ErrorKind.UNAVAILABLE,
        }),
      );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await pressConfirm(canvasElement);
    await canvas.findAllByText(/^ただいま処理できません。/);
    await pressConfirm(canvasElement);
    await canvas.findAllByText(/もう一度確定することはできません。/);
  },
  render: (args) => <RefetchedView {...args} refetched={SOLD_OUT_CART} />,
};

/** スマホ幅で、多くの明細の値段が変わっていた状態。違いの一覧は帯の中でスクロールする。 */
export const ManyChangesOnMobile: Story = {
  ...stopByChanges,
  args: { ...Default.args, cart: LONG_CART, reference: null },
  globals: { viewport: { value: "mobile2", isRotated: false } },
  render: (args) => (
    <RefetchedView
      {...args}
      refetched={{
        ...LONG_CART,
        lines: LONG_CART.lines.map((line) => ({ ...line, unitPrice: "24.99" })),
        subtotalAmount: 34_986,
      }}
    />
  ),
};

/** 横向きの携帯電話より低い画面で、多くの明細の値段が変わっていた状態。帯が画面の高さに収まり、中を送ると確定が見える。 */
export const ManyChangesOnLowScreen: Story = {
  ...ManyChangesOnMobile,
  globals: { viewport: { value: "low" } },
  parameters: {
    viewport: {
      options: { low: { name: "低い画面", styles: { height: "256px", width: "320px" } } },
    },
  },
  play: async (context) => {
    await stopByChanges.play(context);
    await context.canvasElement.ownerDocument.fonts.ready;

    within(context.canvasElement)
      .getByRole("button", { name: "注文を確定する" })
      .scrollIntoView({ behavior: "instant", block: "nearest" });
  },
};
