// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";
import type { Cart, CartLine } from "@/model/cart/cart";
import type { CartCoupon } from "@/model/coupon/coupon";
import { formatMoney } from "@/model/money";

import {
  BLOCKED_CART,
  CART_COUPONS,
  ORDERABLE_CART,
  PARTIALLY_ORDERABLE_CART,
  SUBTOTAL_REFERENCE,
} from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import { PLACE_ORDER_RESEND_CONFLICT_MESSAGE, type PlaceOrderFormState } from "../../../form-state";
import { OrderStage, placeOrderAnswer, refetchedFailure } from "../../../order-stage.fixture";
import { CouponChoice, CouponChoices } from "../coupon-choices/coupon-choices";
import { PlaceOrderStateProvider } from "../place-order-state/place-order-state";
import { OrderSummary } from "./order-summary";

const COUPON_ID = CART_COUPONS[1]?.id ?? null;

const ESTIMATE_LABEL = "クーポン値引き（見込み）";

/** 送信の状態は画面が 1 つだけ持つ。実画面と同じ位置に器を置いて描く。 */
function renderSummary(ui: ReactNode, coupons: readonly CartCoupon[] | null = null) {
  return render(
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={ORDERABLE_CART.lines}>
        {ui}
      </PlaceOrderStateProvider>
    </OrderStage>,
  );
}

const CHANGED_NAME = "ノイズキャンセリングヘッドホン";
const CONFLICT = "在庫か価格が変わりました。";

/** 金額の変わった商品だけを差し替えたカート。 */
function cartWithChanged(replacement: Partial<CartLine>): Cart {
  return {
    ...PARTIALLY_ORDERABLE_CART,
    lines: PARTIALLY_ORDERABLE_CART.lines.map((line) =>
      line.name === CHANGED_NAME ? { ...line, ...replacement } : line,
    ),
  };
}

/** 画面が取り直したカートで描く木。 */
function treeOf(cart: Cart, coupons: readonly CartCoupon[] = CART_COUPONS) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={cart.lines}>
        <CouponChoices title="クーポン">
          {coupons.some(({ id }) => id === COUPON_ID) ? (
            <CouponChoice couponId={COUPON_ID}>選ぶクーポン</CouponChoice>
          ) : null}
        </CouponChoices>
        <OrderSummary cart={cart} reference={null} />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

function refused(): PlaceOrderFormState {
  return refetchedFailure({ formError: CONFLICT, kind: ErrorKind.CONFLICT });
}

/** クーポンを拒まれた応答。実際と同じく、呼ぶたびに別のものを返す。 */
function refusedCoupon(): PlaceOrderFormState {
  return refetchedFailure({
    formError: "クーポンを使えませんでした。",
    fieldErrors: { [COUPON_ID_FIELD]: ["選び直してください。"] },
    kind: ErrorKind.VALIDATION,
  });
}

/** 画面を取り直させる失敗と、その理由の文。 */
const REFETCHING: readonly [string, string, PlaceOrderFormState][] = [
  [
    "見せた内容との違いで止まり",
    "新しい内容を確かめてください。",
    { status: "error", formError: "新しい内容を確かめてください。", contentChanged: true },
  ],
  ["在庫か価格の変化で拒まれ", CONFLICT, refused()],
  ["クーポンを拒まれ", "クーポンを使えませんでした。", refusedCoupon()],
];

/** 理由の文を出している案内の器。記録の案内も `alert` なので、文で見分ける。 */
function noticeOf(reason: string) {
  return screen.getByText(reason).closest('[role="alert"]')?.parentElement;
}

/** クーポンを選び、金額を確かめて「はい」を押し、応答と取り直したカートを同じ更新で届ける。 */
async function acceptAndRefetch(
  answer: PlaceOrderFormState,
  refetched: Cart,
  coupons?: readonly CartCoupon[],
) {
  const response = Promise.withResolvers<PlaceOrderFormState>();
  placeOrderAnswer.mockReturnValueOnce(response.promise);
  settle = () => response.resolve(answer);
  const view = render(treeOf(PARTIALLY_ORDERABLE_CART));

  await userEvent.click(screen.getByRole("radio", { name: "選ぶクーポン" }));
  await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
  await userEvent.click(screen.getByRole("button", { name: "はい" }));
  await act(async () => {
    response.resolve(answer);
    await response.promise;
    view.rerender(treeOf(refetched, coupons));
  });
  expect(placeOrderAnswer.mock.calls[0]?.[0].get(COUPON_ID_FIELD)).toBe(COUPON_ID);

  return view;
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  placeOrderAnswer.mockReset();
  placeOrderAnswer.mockResolvedValue(idleActionState());
});

afterEach(async () => {
  if (vi.isFakeTimers()) act(() => vi.runAllTimers());
  vi.useRealTimers();
  await act(async () => settle());
  settle = () => {};
});

describe("OrderSummary", () => {
  // ----- 事情の無いカートのとき -----
  it("小計と、税と送料がいつ決まるかを出す", () => {
    renderSummary(<OrderSummary cart={ORDERABLE_CART} reference={null} />);

    expect(screen.getByText("$188.97")).toBeVisible();
    expect(screen.getByText("税と送料は、注文を確定した時点で決まります。")).toBeVisible();
  });

  it("参考換算額を受け取れば切り替えを出す", () => {
    renderSummary(<OrderSummary cart={ORDERABLE_CART} reference={SUBTOTAL_REFERENCE} />);

    expect(screen.getByRole("button", { name: "円で見る" })).toBeVisible();
  });

  it("事情の無いカートでは、注記を増やさない", () => {
    renderSummary(<OrderSummary cart={ORDERABLE_CART} reference={null} />);

    expect(screen.queryByText(/外れます|確かめます/)).not.toBeInTheDocument();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderSummary(
      <OrderSummary cart={ORDERABLE_CART} reference={SUBTOTAL_REFERENCE} />,
    );

    expect((await axe(container)).violations).toEqual([]);
  });

  // ----- 金額が変わった明細があるとき -----
  it("金額が変わった明細があるとき、押すと確かめる面を出す", async () => {
    const user = userEvent.setup();

    renderSummary(<OrderSummary cart={PARTIALLY_ORDERABLE_CART} reference={null} />);

    expect(
      screen.getByText("金額の変わった明細は小計に入っていません。確定のときに確かめます。"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "注文を確定する" }));

    expect(await screen.findByRole("alertdialog")).toBeVisible();
  });

  it.each(REFETCHING)(
    "確かめの中から送って%s、取り直しで金額の変わった印が消えたら、確かめは残らず、理由と違いを画面に出して focus を移す",
    async (_, reason, answer) => {
      await acceptAndRefetch(answer, cartWithChanged({ issues: [], unitPrice: "259.00" }));

      expect(await screen.findByText(reason)).toBeVisible();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(noticeOf(reason)).toHaveTextContent(`${CHANGED_NAME}: $249.00 → $259.00`);
      await waitFor(() => expect(noticeOf(reason)).toHaveFocus());

      await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
    },
  );

  it("拒まれたクーポンが取り直しで候補から消えても、拒まれた理由だけを出し、外れた知らせを重ねない", async () => {
    await acceptAndRefetch(
      refusedCoupon(),
      cartWithChanged({ issues: [] }),
      CART_COUPONS.filter(({ id }) => id !== COUPON_ID),
    );

    expect(await screen.findByText("クーポンを使えませんでした。")).toBeVisible();
    expect(screen.getByText("選び直してください。")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "選ぶクーポン" })).not.toBeInTheDocument();
    expect(screen.queryByText("選んでいたクーポンは外れました。")).not.toBeInTheDocument();
  });

  it.each([
    ["金額の変わった印が消えても", cartWithChanged({ issues: [] })],
    ["買える商品が無くなっても", BLOCKED_CART],
  ])(
    "確かめを開いている間に%s、確定の場所へ focus を移し、続けて Enter を押しても送らない",
    async (_, refetched) => {
      const { rerender } = render(treeOf(PARTIALLY_ORDERABLE_CART));

      await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
      rerender(treeOf(refetched));

      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByRole("form", { name: "注文を確定する" })).toHaveFocus();

      await userEvent.keyboard("{Enter}");

      expect(placeOrderAnswer).not.toHaveBeenCalled();
    },
  );

  it("押しても focus がボタンに乗らないブラウザーでも、入れ替わった後の focus を、開く前の要素へ戻さない", async () => {
    const { rerender } = render(treeOf(PARTIALLY_ORDERABLE_CART));

    await userEvent.click(screen.getByRole("radio", { name: "選ぶクーポン" }));
    act(() => screen.getByRole("button", { name: "注文を確定する" }).click());
    expect(screen.getByRole("alertdialog")).toBeVisible();
    // focus の自動の復帰は、確かめが外れた後のタイマーで走る。
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    rerender(treeOf(cartWithChanged({ issues: [] })));
    act(() => vi.runAllTimers());

    expect(screen.getByRole("form", { name: "注文を確定する" })).toHaveFocus();
  });

  it("確かめを開いていなければ、金額の変わった印が消えても focus を動かさない", () => {
    const { rerender } = render(treeOf(PARTIALLY_ORDERABLE_CART));

    rerender(treeOf(cartWithChanged({ issues: [] })));

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeEnabled();
    expect(document.body).toHaveFocus();
  });

  it("確かめが入れ替わった後に確定が拒まれたら、focus を理由へ移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValueOnce(response.promise);
    settle = () => response.resolve(idleActionState());
    const { rerender } = render(treeOf(PARTIALLY_ORDERABLE_CART));

    await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    rerender(treeOf(cartWithChanged({ issues: [] })));

    expect(screen.getByRole("form", { name: "注文を確定する" })).toHaveFocus();

    await act(async () => response.resolve(refused()));

    await waitFor(() => expect(noticeOf(CONFLICT)).toHaveFocus());
  });

  it("前の結果が分からないまま送り直して競合し、取り直しで印が消えても、購入履歴の案内を画面に出す", async () => {
    const { rerender } = await acceptAndRefetch(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      PARTIALLY_ORDERABLE_CART,
    );
    placeOrderAnswer.mockResolvedValueOnce(refused());
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE);
    rerender(treeOf(cartWithChanged({ issues: [] })));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toBeVisible();
    await waitFor(() => expect(noticeOf(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toHaveFocus());
  });

  it.each(REFETCHING)(
    "%s、取り直した内容で金額がまた変わっていたら、確かめを閉じ、確定を押したときにあらためて開く",
    async (_, reason, answer) => {
      await acceptAndRefetch(answer, cartWithChanged({ unitPrice: "259.00" }));

      expect(await screen.findByText(reason)).toBeVisible();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));

      expect(
        within(screen.getByRole("alertdialog")).getByText(`${CHANGED_NAME}: $249.00 → $259.00`),
      ).toBeVisible();
      expect(placeOrderAnswer).toHaveBeenCalledOnce();
    },
  );

  // ----- 買えない明細があるとき -----
  it("買えない明細があるとき、外れることを添える", () => {
    renderSummary(<OrderSummary cart={PARTIALLY_ORDERABLE_CART} reference={null} />);

    expect(screen.getByText("買えない明細は今回の購入から外れます。")).toBeVisible();
  });

  // ----- 確定できる明細が 1 件だけのとき -----
  it("確定できる明細が 1 件だけでも押せる", () => {
    const cart = { lines: ORDERABLE_CART.lines.slice(0, 1), subtotalAmount: 5997 };

    renderSummary(<OrderSummary cart={cart} reference={null} />);

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeEnabled();
  });

  // ----- 確定できる明細が無いとき -----
  it("確定できる明細が無ければ押せない", () => {
    renderSummary(<OrderSummary cart={BLOCKED_CART} reference={null} />);

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeDisabled();
  });

  // ----- クーポンの候補があるとき -----
  it("クーポンを選んでいなければ、値引きの見込みを出さない", () => {
    renderSummary(<OrderSummary cart={ORDERABLE_CART} reference={null} />, CART_COUPONS);

    expect(screen.queryByText(ESTIMATE_LABEL)).not.toBeInTheDocument();
  });

  it("クーポンを選ぶと値引きの見込みを別の行に出し、小計からは差し引かない", async () => {
    const user = userEvent.setup();
    const coupon = CART_COUPONS[1];

    if (coupon === undefined) throw new Error("クーポンの候補が無い");

    renderSummary(
      <>
        <CouponChoices title="クーポン">
          <CouponChoice couponId={coupon.id}>選ぶクーポン</CouponChoice>
        </CouponChoices>
        <OrderSummary cart={ORDERABLE_CART} reference={null} />
      </>,
      CART_COUPONS,
    );
    await user.click(screen.getByRole("radio", { name: "選ぶクーポン" }));

    expect(screen.getByText(ESTIMATE_LABEL)).toBeVisible();
    expect(screen.getByText(formatMoney(-coupon.discountAmount))).toBeVisible();
    expect(screen.getByText(formatMoney(ORDERABLE_CART.subtotalAmount))).toBeVisible();
    expect(
      screen.queryByText(formatMoney(ORDERABLE_CART.subtotalAmount - coupon.discountAmount)),
    ).not.toBeInTheDocument();
  });
});
