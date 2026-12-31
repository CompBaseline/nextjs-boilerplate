// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useCallback, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { hideableArea } from "@/components/personal-layer.fixture";
import { openedWith, sentView } from "@/components/recorded-submission.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { CartLine } from "@/model/cart/cart";
import { type CartCoupon, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { formatMoney } from "@/model/money";

import { EARPHONE_LINE, ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import { PLACE_ORDER_RESEND_CONFLICT_MESSAGE, type PlaceOrderFormState } from "../../../form-state";
import { OrderStage, placeOrderAnswer, refetchedFailure } from "../../../order-stage.fixture";
import { CouponField } from "../coupon-field/coupon-field";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PlaceOrderError, PlaceOrderSubmit, PlaceOrderUnreadable } from "./place-order-submit";

const LABEL = "注文を確定する";
const COUPON_DROPPED = "選んでいたクーポンは外れました。";
const COUPON: CartCoupon = {
  id: toCouponId("0193a1c0-0001-7000-8000-000000000001"),
  discount: { kind: "flat", value: "5.00" },
  scopeKind: "all",
  discountAmount: 500,
  expiresAt: new Date("2027-06-30T14:59:59Z"),
};
const OTHER_COUPON: CartCoupon = {
  ...COUPON,
  id: toCouponId("0193a1c0-0001-7000-8000-000000000002"),
  discount: { kind: "flat", value: "3.00" },
  discountAmount: 300,
};

/**
 * 送信部と失敗の表示を、実画面と同じ器の中で描く。
 *
 * 状態を props で差し込まないのは、この 2 つが読むのが器の持つ 1 つの状態だからで、差し込むと
 * 「器と繋がっているか」を確かめられなくなる。
 */
function renderSubmit({ orderable = true, fullWidth = false } = {}) {
  return render(
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm fullWidth={fullWidth} orderable={orderable} />
      </PlaceOrderStateProvider>
    </OrderStage>,
  );
}

/** 器の中で送信できる最小の姿。送信先は器が持つものをそのまま使う。 */
function PlaceOrderForm({ orderable, fullWidth }: { orderable: boolean; fullWidth: boolean }) {
  const { couponId, formAction, idempotencyKey } = usePlaceOrderState();

  return (
    <form action={formAction}>
      <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
      {couponId === null ? null : <input name={COUPON_ID_FIELD} type="hidden" value={couponId} />}
      <PlaceOrderSubmit fullWidth={fullWidth} label={LABEL} orderable={orderable} />
      <PlaceOrderError />
    </form>
  );
}

function SelectNoCouponButton() {
  const { selectCoupon } = usePlaceOrderState();
  const select = useCallback(() => selectCoupon(null), [selectCoupon]);

  return (
    <button type="button" onClick={select}>
      クーポンを使わない
    </button>
  );
}

/** 画面が更新されるたびに、描画の前に focus がどこにあるかを書き留める。 */
function FocusProbe({ onCommit, children }: { onCommit: () => void; children: ReactNode }) {
  usePlaceOrderState();
  useLayoutEffect(onCommit);

  return children;
}

function renderWithCouponChoice() {
  return render(
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <SelectNoCouponButton />
      </PlaceOrderStateProvider>
    </OrderStage>,
  );
}

/** 理由の文を出している案内の器。記録の案内も `alert` なので、文で見分ける。 */
function noticeOf(reason: string) {
  return screen.getByText(reason).closest('[role="alert"]')?.parentElement;
}

async function submit() {
  await userEvent.click(screen.getByRole("button", { name: LABEL }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

function respondWith(state: PlaceOrderFormState) {
  placeOrderAnswer.mockResolvedValue(state);
}

/** 見せた内容との違いで止まった応答。実際と同じく、呼ぶたびに別のものを返す。 */
function stopped(): PlaceOrderFormState {
  return {
    status: "error",
    formError: "新しい内容を確かめてください。",
    contentChanged: true,
  };
}

const REMAINING = ORDERABLE_CART.lines.slice(1);
const SOLD_OUT = ORDERABLE_CART.lines.map(
  (line): CartLine => ({ ...line, issues: ["outOfStock"] }),
);

/** 送信の部品を、画面が取り直した明細で描く木。 */
function treeOf(lines: readonly CartLine[]) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <SelectNoCouponButton />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

/** 違いで止まり、画面が取り直されたところまで進める。先に結果の定まらない失敗を挟める。 */
async function stopWith(lines: readonly CartLine[], { outcomeOpen = false } = {}) {
  if (outcomeOpen) {
    placeOrderAnswer.mockResolvedValueOnce(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
  }

  placeOrderAnswer.mockResolvedValueOnce(stopped());
  const view = render(treeOf(ORDERABLE_CART.lines));

  if (outcomeOpen) {
    await submit();
    await screen.findByText("いまは確定できません。");
  }

  await submit();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: LABEL })).not.toHaveAttribute("aria-disabled"),
  );
  view.rerender(treeOf(lines));

  return view;
}

/** 在庫か価格の変化で拒まれた応答。実際と同じく、呼ぶたびに別のものを返す。 */
function refused(): PlaceOrderFormState {
  return refetchedFailure({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT });
}

/** クーポンを名指しして拒まれた応答。 */
function refusedCoupon(): PlaceOrderFormState {
  return refetchedFailure({
    formError: "クーポンを使えませんでした。",
    fieldErrors: { [COUPON_ID_FIELD]: ["このクーポンは使えなくなりました。"] },
    kind: ErrorKind.VALIDATION,
  });
}

function SelectCouponButton() {
  const { selectCoupon } = usePlaceOrderState();
  const select = useCallback(() => selectCoupon(COUPON.id), [selectCoupon]);

  return (
    <button type="button" onClick={select}>
      クーポンを選ぶ
    </button>
  );
}

/** クーポンを選べる木。 */
function couponTreeOf(
  coupons: readonly CartCoupon[],
  lines: readonly CartLine[] = ORDERABLE_CART.lines,
) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <SelectCouponButton />
        <SelectNoCouponButton />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

/** 実物のクーポンの欄で選べる木。 */
function couponFieldTreeOf(coupons: readonly CartCoupon[]) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <CouponField coupons={coupons} />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

/** 候補 1 枚の選択肢。値引き額で見分ける。 */
function couponRadio(coupon: CartCoupon) {
  return screen.getByRole("radio", {
    name: (name) => name.includes(formatMoney(-coupon.discountAmount)),
  });
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  placeOrderAnswer.mockReset();
  respondWith(succeededActionState("PURCHASE-CODE"));
});

afterEach(async () => {
  await act(async () => settle());
  settle = () => {};
});

describe("PlaceOrderSubmit", () => {
  it("受け取った文言で送信する操作を出す", () => {
    renderSubmit();

    const button = screen.getByRole("button", { name: LABEL });

    expect(button).toHaveAttribute("type", "submit");
    expect(button).toBeEnabled();
  });

  it("幅を占めるかどうかを呼び出し元が決める", () => {
    renderSubmit({ fullWidth: true });

    expect(screen.getByRole("button", { name: LABEL })).toHaveClass("w-full");
  });

  it("送っている間は、押せなくしたうえで進行を読み上げる", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(succeededActionState("PURCHASE-CODE"));

    renderSubmit();
    await submit();

    expect(await screen.findByRole("button", { name: "注文を確定しています" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    settle();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: LABEL })).not.toHaveAttribute("aria-disabled"),
    );
  });

  it("前の注文の結果を確かめているあいだは押せず、確かめ終えたら押せる。focus は、確かめる操作に残る", async () => {
    const checking = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValueOnce(checking.promise);
    settle = () => checking.resolve(failedActionState({ kind: ErrorKind.UNAVAILABLE }));

    render(
      <OrderStage opened={openedWith(sentView())}>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <PlaceOrderForm fullWidth={false} orderable />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const check = screen.getByRole("button", { name: "前の注文の結果を確かめる" });
    await userEvent.click(check);

    expect(screen.getByRole("button", { name: LABEL })).toBeDisabled();
    expect(check).toHaveFocus();

    await act(async () => settle());

    expect(screen.getByRole("button", { name: LABEL })).toBeEnabled();
    expect(check).toHaveFocus();
  });

  it("確定できる明細が無ければ押せない", () => {
    renderSubmit({ orderable: false });

    expect(screen.getByRole("button", { name: LABEL })).toBeDisabled();
  });
});

describe("PlaceOrderError", () => {
  it("まだ送っていない状態では何も出さない", () => {
    renderSubmit();

    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("成立した状態では何も出さない", async () => {
    renderSubmit();
    await submit();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: LABEL })).not.toHaveAttribute("aria-disabled"),
    );
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("失敗の理由を出す", async () => {
    respondWith(failedActionState({ formError: "在庫が変わりました。" }));

    renderSubmit();
    await submit();

    expect(await screen.findByText("在庫が変わりました。")).toBeVisible();
    expect(screen.getByText("注文を確定できませんでした")).toBeVisible();
  });

  it("理由の無い失敗では何も出さない", async () => {
    respondWith(failedActionState());

    renderSubmit();
    await submit();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: LABEL })).not.toHaveAttribute("aria-disabled"),
    );
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("クーポンを名指しした拒否の後にクーポンを選び直すと、理由を消す", async () => {
    respondWith(refusedCoupon());

    renderWithCouponChoice();
    await submit();
    await screen.findByText("クーポンを使えませんでした。");
    await userEvent.click(screen.getByRole("button", { name: "クーポンを使わない" }));

    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("衝突で拒まれた後にクーポンを選び直しても、理由を出したまま", async () => {
    respondWith(refetchedFailure({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT }));

    renderWithCouponChoice();
    await submit();
    await screen.findByText("在庫が変わりました。");
    await userEvent.click(screen.getByRole("button", { name: "クーポンを使わない" }));

    expect(screen.getByText("在庫が変わりました。")).toBeVisible();
    expect(screen.getByText("注文を確定できませんでした")).toBeVisible();
  });

  it("結果の定まらない失敗の後は、クーポンを選び直そうとしても理由を出したまま", async () => {
    respondWith(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );

    renderWithCouponChoice();
    await submit();
    await screen.findByText("いまは確定できません。");
    await userEvent.click(screen.getByRole("button", { name: "クーポンを使わない" }));

    expect(screen.getByText("いまは確定できません。")).toBeVisible();
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("見せた内容との違いで止まったら、確定の失敗とは言わず、いま見せている内容との違いを並べる", async () => {
    await stopWith(REMAINING);

    expect(screen.getByText("注文の内容が変わりました")).toBeVisible();
    expect(screen.getByText("新しい内容を確かめてください。")).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "ワイヤレスイヤホン: カートから無くなりました",
    );
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("止まった後にもう一度取り直されたら、並べる違いも、そのときの内容に合わせる", async () => {
    const { rerender } = await stopWith(REMAINING);
    rerender(treeOf([{ ...EARPHONE_LINE, unitPrice: "24.99" }, ...REMAINING]));

    expect(screen.getByRole("listitem")).toHaveTextContent("ワイヤレスイヤホン: $19.99 → $24.99");
  });

  it("また止まったら、下まで見ていた一覧を先頭から見せる", async () => {
    const { rerender } = await stopWith(REMAINING);
    const list = screen.getByRole("group", { name: "変わった内容" });
    list.scrollTop = 40;
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValueOnce(response.promise);
    settle = () => response.resolve(stopped());
    await submit();

    expect(screen.getByRole("group", { name: "変わった内容" })).toBe(list);
    expect(list.scrollTop).toBe(40);

    await act(async () => {
      response.resolve(stopped());
      await response.promise;
      rerender(treeOf([{ ...EARPHONE_LINE, unitPrice: "24.99" }, ...REMAINING]));
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("注文に加わりました");
    expect(screen.getByRole("group", { name: "変わった内容" }).scrollTop).toBe(0);
  });

  it("止まった後の取り直しで違いだけが替わったら、見ていた一覧の位置を保つ", async () => {
    const { rerender } = await stopWith(REMAINING);
    const list = screen.getByRole("group", { name: "変わった内容" });
    list.scrollTop = 40;
    rerender(treeOf([{ ...EARPHONE_LINE, unitPrice: "24.99" }, ...REMAINING]));

    expect(screen.getByRole("group", { name: "変わった内容" })).toBe(list);
    expect(list.scrollTop).toBe(40);
  });

  it("取り直した内容が見せたものと同じに戻っていたら、理由だけを出す", async () => {
    await stopWith(ORDERABLE_CART.lines);

    expect(screen.getByText("注文の内容が変わりました")).toBeVisible();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("買える明細が残らなければ、もう一度の確定を求めず、購入できる商品が無いと言う", async () => {
    await stopWith(SOLD_OUT);

    expect(screen.getByText("注文の内容が変わりました")).toBeVisible();
    expect(screen.getByText(/購入できる商品がありません/)).toBeVisible();
    expect(screen.queryByText("新しい内容を確かめてください。")).not.toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      SOLD_OUT.map(({ name }) => `${name}: 購入できなくなりました`),
    );
  });

  it("前回の結果が分からないまま違いで止まったら、今回は送っていないことと購入履歴を案内する", async () => {
    await stopWith(REMAINING, { outcomeOpen: true });

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(
      screen.getByText(
        /今回の注文は送っていません。購入履歴で前回の注文を確かめてから、もう一度確定してください。$/,
      ),
    ).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("カートから無くなりました");
  });

  it("前回の結果が分からず、買える明細も残らなければ、もう一度の確定を求めない", async () => {
    await stopWith(SOLD_OUT, { outcomeOpen: true });

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(
      screen.getByText(/今回の注文は送っていません。購入履歴で前回の注文を確かめてください。$/),
    ).toBeVisible();
    expect(screen.queryByText(/購入できる商品がありません/)).not.toBeInTheDocument();
  });

  it("違いで止まったら、もう一度確定できるときも、理由へ focus を移す", async () => {
    await stopWith(REMAINING);

    expect(screen.getByRole("button", { name: LABEL })).toBeEnabled();
    expect(screen.getByRole("alert").parentElement).toHaveFocus();

    placeOrderAnswer.mockResolvedValueOnce(stopped());
    await submit();
    expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
  });

  it("違いで止まった理由は、画面に出る前に focus を受け取る", async () => {
    const focused: boolean[] = [];
    const record = () => {
      const alert = screen.queryByRole("alert");

      if (alert !== null) {
        focused.push(alert.parentElement === document.activeElement);
      }
    };
    respondWith(stopped());
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <FocusProbe onCommit={record}>
            <PlaceOrderForm fullWidth={false} orderable />
          </FocusProbe>
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    await submit();
    await screen.findByRole("alert");

    expect(focused[0]).toBe(true);
  });

  it("違いのほかの理由で失敗したら、押したボタンに focus を残す", async () => {
    await stopWith(REMAINING);
    respondWith(failedActionState({ formError: "いまは確定できません。" }));
    await submit();
    await screen.findByText("いまは確定できません。");

    expect(screen.getByRole("button", { name: LABEL })).toHaveFocus();
  });

  it("違いで止まったとき、focus が行き場を失っていれば理由へ移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);

    renderWithCouponChoice();
    await submit();
    const elsewhere = screen.getByRole("button", { name: "クーポンを使わない" });
    act(() => {
      elsewhere.focus();
      elsewhere.blur();
    });
    expect(document.body).toHaveFocus();
    await act(async () => response.resolve(stopped()));

    const alert = await screen.findByRole("alert");

    expect(alert.parentElement).toHaveFocus();
  });

  it("隠れている間に違いで止まったら、見えた後に、理由へ focus を移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(stopped());
    const { hide, show, wrapper } = hideableArea();
    render(treeOf(ORDERABLE_CART.lines), { wrapper });
    await submit();
    act(hide);
    await act(async () => response.resolve(stopped()));
    const alert = await screen.findByRole("alert");
    expect(document.body).toHaveFocus();

    act(show);

    expect(alert.parentElement).toHaveFocus();
  });

  it("違いで止まったとき、利用者が別の操作へ移っていれば focus を奪わない", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);

    renderWithCouponChoice();
    await submit();
    const elsewhere = screen.getByRole("button", { name: "クーポンを使わない" });
    act(() => elsewhere.focus());
    await act(async () => response.resolve(stopped()));
    await screen.findByText("注文の内容が変わりました");

    expect(elsewhere).toHaveFocus();
  });

  it("違いで止まったとき、利用者が別の form のボタンへ移っていれば focus を奪わない", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(stopped());

    renderSubmit();
    render(
      <form>
        <button type="submit">検索</button>
      </form>,
    );
    await submit();
    const elsewhere = screen.getByRole("button", { name: "検索" });
    act(() => elsewhere.focus());
    await act(async () => response.resolve(stopped()));
    await screen.findByText("注文の内容が変わりました");

    expect(elsewhere).toHaveFocus();
  });

  it("在庫か価格の変化で拒まれたら、確定できなかったことと、いまの内容との違いを並べ、そこへ focus を移す", async () => {
    respondWith(refused());
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("在庫が変わりました。");
    rerender(treeOf(REMAINING));

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("注文を確定できませんでした")).toBeVisible();
    expect(alert.getByText("在庫が変わりました。")).toBeVisible();
    expect(alert.getByRole("listitem")).toHaveTextContent(
      "ワイヤレスイヤホン: カートから無くなりました",
    );
    expect(screen.getByRole("alert").parentElement).toHaveFocus();
  });

  it("また拒まれたら、下まで見ていた一覧を先頭から見せる", async () => {
    respondWith(refused());
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("在庫が変わりました。");
    rerender(treeOf(REMAINING));
    const list = screen.getByRole("group", { name: "変わった内容" });
    list.scrollTop = 40;
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValueOnce(response.promise);
    settle = () => response.resolve(refused());
    await submit();

    expect(screen.getByRole("group", { name: "変わった内容" })).toBe(list);
    expect(list.scrollTop).toBe(40);

    await act(async () => {
      response.resolve(refused());
      await response.promise;
      rerender(treeOf([{ ...EARPHONE_LINE, unitPrice: "24.99" }, ...REMAINING]));
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("注文に加わりました");
    expect(screen.getByRole("group", { name: "変わった内容" }).scrollTop).toBe(0);
  });

  it.each<[string, string, PlaceOrderFormState]>([
    ["在庫か価格の変化で拒まれた", "在庫が変わりました。", refused()],
    ["クーポンを拒まれた", "クーポンを使えませんでした。", refusedCoupon()],
    [
      "分類を持たない失敗の",
      "いまは読めません。",
      failedActionState({ formError: "いまは読めません。" }),
    ],
  ])("%s後に買える明細が残らなければ、購入できる商品が無いと言う", async (_, reason, answer) => {
    respondWith(answer);
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText(reason);
    rerender(treeOf(SOLD_OUT));

    expect(
      screen.getByText(
        "購入できる商品がありません。カートの内容を確かめてから、もう一度お試しください。",
      ),
    ).toBeVisible();
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });

  it("結果の分からない失敗の後は、送り直して競合しても、買える明細が残らなければ購入履歴の確かめだけを案内する", async () => {
    const guide =
      "前回の注文が成立したかは、まだ分かりません。いま購入できる商品がないため、もう一度確定することはできません。購入履歴で前回の注文を確かめてください。";
    placeOrderAnswer
      .mockResolvedValueOnce(
        failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(refused());
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("いまは確定できません。");
    rerender(treeOf(SOLD_OUT));

    expect(screen.getByText(guide)).toBeVisible();

    rerender(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE);
    rerender(treeOf(SOLD_OUT));

    expect(screen.getByText(guide)).toBeVisible();
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      SOLD_OUT.map(({ name }) => `${name}: 購入できなくなりました`),
    );
  });

  it("前の結果が分からないまま送り直して競合したら、購入履歴の案内といまの内容との違いを出し、そこへ focus を移す", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(
        failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(refused());
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("いまは確定できません。");
    await submit();
    await screen.findByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE);

    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();

    rerender(treeOf(REMAINING));

    expect(screen.getByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("カートから無くなりました");
    expect(noticeOf(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toHaveFocus();
  });

  it("クーポンを拒まれたら、確定できなかったことと、いまの内容との違いを並べ、そこへ focus を移す", async () => {
    respondWith(refusedCoupon());
    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("クーポンを使えませんでした。");
    rerender(treeOf(REMAINING));

    const alert = within(screen.getByRole("alert"));

    expect(alert.getByText("クーポンを使えませんでした。")).toBeVisible();
    expect(alert.getByRole("listitem")).toHaveTextContent("カートから無くなりました");
    expect(screen.getByRole("alert").parentElement).toHaveFocus();
  });

  it("選んでいたクーポンが外れたら、使わない注文になることを出し、選び直すとそれだけを消す", async () => {
    respondWith(refused());
    const { rerender } = render(couponFieldTreeOf([COUPON, OTHER_COUPON]));
    await userEvent.click(couponRadio(COUPON));

    expect(screen.queryByText(COUPON_DROPPED)).not.toBeInTheDocument();

    await submit();
    await screen.findByText("在庫が変わりました。");
    rerender(couponFieldTreeOf([OTHER_COUPON]));

    expect(screen.getByText(COUPON_DROPPED)).toBeVisible();
    expect(
      screen.getByText("このまま確定すると、クーポンを使わない注文になります。"),
    ).toBeVisible();

    await userEvent.click(couponRadio(OTHER_COUPON));

    expect(couponRadio(OTHER_COUPON)).toBeChecked();
    expect(screen.queryByText(COUPON_DROPPED)).not.toBeInTheDocument();
    expect(
      screen.queryByText("このまま確定すると、クーポンを使わない注文になります。"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("在庫が変わりました。")).toBeVisible();
  });

  it("クーポンそのものを拒まれて候補から消えたら、外れたことは重ねて言わない", async () => {
    respondWith(refusedCoupon());
    const { rerender } = render(couponTreeOf([COUPON]));
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await submit();
    await screen.findByText("クーポンを使えませんでした。");
    expect(placeOrderAnswer.mock.calls[0]?.[0].get(COUPON_ID_FIELD)).toBe(COUPON.id);
    rerender(couponTreeOf([]));
    await act(() => new Promise((resolve) => setTimeout(resolve)));

    expect(screen.getByText("クーポンを使えませんでした。")).toBeVisible();
    expect(screen.queryByText(COUPON_DROPPED)).not.toBeInTheDocument();
  });

  it("買える明細が残らなければ、クーポンが外れても、確定した後のことは言わない", async () => {
    const { rerender } = render(couponTreeOf([COUPON]));
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    rerender(couponTreeOf([], SOLD_OUT));
    await act(() => new Promise((resolve) => setTimeout(resolve)));

    expect(screen.queryByText(COUPON_DROPPED)).not.toBeInTheDocument();

    rerender(couponTreeOf([]));

    expect(screen.getByText(COUPON_DROPPED)).toBeVisible();
  });

  it("違いを並べても a11y 自動検査に違反しない", async () => {
    const { container } = await stopWith(REMAINING);

    expect((await axe(container)).violations).toEqual([]);
  });

  it("a11y 自動検査に違反しない", async () => {
    respondWith(failedActionState({ formError: "在庫が変わりました。" }));

    const { container } = renderSubmit();

    await submit();
    await screen.findByText("在庫が変わりました。");

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("PlaceOrderUnreadable", () => {
  function unreadable() {
    return (
      <OrderStage>
        <PlaceOrderUnreadable />
      </OrderStage>
    );
  }

  it("まだ送っていない状態では何も出さない", () => {
    render(unreadable());

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("違いで止まった後に中身を読めなければ、確定ではなく再試行を求め、違いは並べない", async () => {
    const { rerender } = await stopWith(REMAINING);
    rerender(unreadable());

    expect(screen.getByText("注文の内容が変わりました")).toBeVisible();
    expect(
      screen.getByText(
        "注文はまだ確定していません。最新の内容を読み込めませんでした。「再試行」を押して、内容を確かめてください。",
      ),
    ).toBeVisible();
    expect(screen.queryByText("新しい内容を確かめてください。")).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("前回の結果が分からないまま止まっていれば、購入履歴の確かめだけを案内する", async () => {
    const { rerender } = await stopWith(REMAINING, { outcomeOpen: true });
    rerender(unreadable());

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(
      screen.getByText(/今回の注文は送っていません。購入履歴で前回の注文を確かめてください。$/),
    ).toBeVisible();
  });

  it("違い以外の失敗の後なら、その理由をそのまま出す", async () => {
    respondWith(refetchedFailure({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT }));

    const { rerender } = render(treeOf(ORDERABLE_CART.lines));
    await submit();
    await screen.findByText("在庫が変わりました。");
    rerender(unreadable());

    expect(screen.getByText("注文を確定できませんでした")).toBeVisible();
    expect(screen.getByText("在庫が変わりました。")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container, rerender } = await stopWith(REMAINING);
    rerender(unreadable());

    expect((await axe(container)).violations).toEqual([]);
  });
});
