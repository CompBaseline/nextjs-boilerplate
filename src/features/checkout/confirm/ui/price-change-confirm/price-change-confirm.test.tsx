// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import {
  openedWith,
  recordedActions,
  sentView,
  stoppedReply,
} from "@/components/recorded-submission.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState } from "@/model/action-state";
import type { CartLine } from "@/model/cart/cart";
import { type CartCoupon, type CouponId, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { PARTIALLY_ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "../../../form-fields";
import { PLACE_ORDER_RESEND_CONFLICT_MESSAGE, type PlaceOrderFormState } from "../../../form-state";
import { OrderStage, placeOrderAnswer, refetchedFailure } from "../../../order-stage.fixture";
import { encodeShownLines } from "../../../shown-lines";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PriceChangeConfirm } from "./price-change-confirm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 送り直しへの拒否を、サーバーが結果の分からない失敗に替えたときの文言。 */
const UNCLEAR_MESSAGE = getDefaultErrorMeta(ErrorKind.INTERNAL).message;
const NAMES = ["ノイズキャンセリングヘッドホン"];
const COUPON: CartCoupon = {
  id: toCouponId("0193a1c0-0001-7000-8000-000000000001"),
  discount: { kind: "flat", value: "5.00" },
  scopeKind: "all",
  discountAmount: 500,
  expiresAt: new Date("2027-06-30T14:59:59Z"),
};

/** 確かめた商品の値段が、もう一度変わった明細。 */
const REPRICED = PARTIALLY_ORDERABLE_CART.lines.map((line) =>
  line.name === NAMES[0] ? { ...line, unitPrice: "259.00" } : line,
);

function renderConfirm(orderable = true, opened = openedWith()) {
  return render(
    <OrderStage opened={opened}>
      <PlaceOrderStateProvider coupons={[]} lines={PARTIALLY_ORDERABLE_CART.lines}>
        <PriceChangeConfirm changedNames={NAMES} orderable={orderable} />
      </PlaceOrderStateProvider>
    </OrderStage>,
  );
}

/** クーポンを選び直す引き手。選択は器が持つため、同じ器の中から選ぶ。 */
function SelectCouponButton({ couponId, label }: { couponId: CouponId | null; label: string }) {
  const { selectCoupon } = usePlaceOrderState();
  const select = useCallback(() => selectCoupon(couponId), [selectCoupon, couponId]);

  return (
    <button type="button" onClick={select}>
      {label}
    </button>
  );
}

function treeOf({
  coupons = [COUPON],
  lines = PARTIALLY_ORDERABLE_CART.lines,
}: {
  coupons?: readonly CartCoupon[];
  lines?: readonly CartLine[];
} = {}) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={lines}>
        <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
        <PriceChangeConfirm changedNames={NAMES} orderable />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

function renderWithCoupon() {
  return render(treeOf());
}

/** 見せた内容との違いで止まった応答。実際と同じく、呼ぶたびに別のものを返す。 */
function stoppedByChanges(): PlaceOrderFormState {
  return {
    status: "error",
    formError: "新しい内容を確かめてください。",
    contentChanged: true,
  };
}

/** 在庫か価格の変化で拒まれた応答。実際と同じく、呼ぶたびに別のものを返す。 */
function refusedByChanges(): PlaceOrderFormState {
  return refetchedFailure({ formError: "在庫か価格が変わりました。", kind: ErrorKind.CONFLICT });
}

/** 確定の送信のうち、0 始まりで call 番目に載った中身。 */
function sent(call: number): [string, FormDataEntryValue][] {
  return [...(placeOrderAnswer.mock.calls[call]?.[0] ?? [])];
}

/** 理由の文を出している案内の器。記録の案内も `alert` なので、文で見分ける。 */
function noticeOf(reason: string) {
  return screen.getByText(reason).closest('[role="alert"]')?.parentElement;
}

async function open() {
  await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  placeOrderAnswer.mockReset();
});

afterEach(async () => {
  if (vi.isFakeTimers()) act(() => vi.runAllTimers());
  vi.useRealTimers();
  await act(async () => settle());
  settle = () => {};
});

describe("PriceChangeConfirm", () => {
  it("押すまで確かめを出さない", () => {
    renderConfirm();

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("押すと、金額が変わったことと対象を出す", async () => {
    renderConfirm();

    await open();

    const dialog = screen.getByRole("alertdialog", { name: "金額が変わっています" });

    expect(dialog).toBeVisible();
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(NAMES);
  });

  it("出口を 3 つ置く", async () => {
    renderConfirm();

    await open();

    const dialog = within(screen.getByRole("alertdialog"));

    expect(dialog.getByRole("button", { name: "はい" })).toBeEnabled();
    expect(dialog.getByRole("button", { name: "確認へ戻る" })).toBeEnabled();
    expect(dialog.getByRole("link", { name: "カートを修正する" })).toHaveAttribute("href", "/cart");
  });

  it("確かめの中から、画面で見せた明細と鍵だけを送る", async () => {
    placeOrderAnswer.mockImplementation(async () => stoppedByChanges());
    renderWithCoupon();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(sent(0)).toStrictEqual([
      [IDEMPOTENCY_KEY_FIELD, expect.stringMatching(UUID)],
      [SHOWN_LINES_FIELD, encodeShownLines(PARTIALLY_ORDERABLE_CART.lines)],
    ]);
  });

  it("クーポンを選んでいれば、それも確かめの中から送る", async () => {
    placeOrderAnswer.mockImplementation(async () => stoppedByChanges());
    renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(sent(0)).toStrictEqual([
      [IDEMPOTENCY_KEY_FIELD, expect.stringMatching(UUID)],
      [SHOWN_LINES_FIELD, encodeShownLines(PARTIALLY_ORDERABLE_CART.lines)],
      [COUPON_ID_FIELD, COUPON.id],
    ]);
  });

  it("組み直された画面で描き直しても、送信へ載せる鍵は変えない", async () => {
    const { rerender } = renderConfirm();

    await open();
    const first = screen
      .getByRole("alertdialog")
      .querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)
      ?.getAttribute("value");
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));
    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={PARTIALLY_ORDERABLE_CART.lines}>
          <PriceChangeConfirm changedNames={NAMES} orderable />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await open();

    expect(first).toMatch(UUID);
    expect(
      screen.getByRole("alertdialog").querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`),
    ).toHaveValue(first);
  });

  it("閉じるだけの操作で確かめから戻れる", async () => {
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("見せた内容との違いで止まったら、確かめを閉じて理由を画面に出し、そこへ focus を移す", async () => {
    placeOrderAnswer.mockImplementation(async () => stoppedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    const reason = await screen.findByText("新しい内容を確かめてください。");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(reason).toBeVisible();
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
  });

  it("在庫か価格の変化で拒まれたら、確かめを閉じて理由と違いを画面に出し、そこへ focus を移す", async () => {
    placeOrderAnswer.mockImplementation(async () => refusedByChanges());
    const { rerender } = render(treeOf());

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("在庫か価格が変わりました。");
    rerender(treeOf({ lines: REPRICED }));

    const alert = within(screen.getByRole("alert"));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(alert.getByText("在庫か価格が変わりました。")).toBeVisible();
    expect(alert.getByRole("listitem")).toBeVisible();
    expect(screen.getByText("注文を確定できませんでした")).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent(`${NAMES[0]}: $249.00 → $259.00`);
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
  });

  it("拒まれた後にもう一度送ってまた拒まれても、確かめを閉じる", async () => {
    placeOrderAnswer.mockImplementation(async () => refusedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("在庫か価格が変わりました。");
    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
  });

  it("前の結果が分からないまま送り直して競合したら、確かめを閉じて理由と違いを画面に出し、そこへ focus を移す", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(
        failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(refusedByChanges());
    const { rerender } = render(treeOf());

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("いまは確定できません。");
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText(PLACE_ORDER_RESEND_CONFLICT_MESSAGE);
    rerender(treeOf({ lines: REPRICED }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(noticeOf(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toHaveTextContent(
      "結果を確認できませんでした",
    );
    expect(screen.getByRole("listitem")).toHaveTextContent(`${NAMES[0]}: $249.00 → $259.00`);
    expect(sent(1)).toStrictEqual(sent(0));
    await waitFor(() => expect(noticeOf(PLACE_ORDER_RESEND_CONFLICT_MESSAGE)).toHaveFocus());
  });

  it("前の結果が分からないまま送り直してクーポンで拒まれても、確かめを閉じて、前の結果が分からないことを画面に出し、同じ鍵を保つ", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(
        failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValue(
        refetchedFailure({
          formError: "クーポンを使えませんでした。",
          fieldErrors: { [COUPON_ID_FIELD]: ["選び直してください。"] },
          kind: ErrorKind.VALIDATION,
        }),
      );
    renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("いまは確定できません。");
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(noticeOf(UNCLEAR_MESSAGE)).toHaveFocus());
    expect(noticeOf(UNCLEAR_MESSAGE)).toHaveTextContent("結果を確認できませんでした");

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(sent(0)).toContainEqual([COUPON_ID_FIELD, COUPON.id]);
    expect(sent(1)).toStrictEqual(sent(0));
    expect(sent(2)).toStrictEqual(sent(0));
  });

  it("クーポンの拒否では、確かめを閉じて理由を画面に出し、そこへ focus を移す", async () => {
    placeOrderAnswer.mockResolvedValue(
      refetchedFailure({
        formError: "クーポンを使えませんでした。",
        fieldErrors: { [COUPON_ID_FIELD]: ["選び直してください。"] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(await screen.findByText("クーポンを使えませんでした。")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
  });

  it("確かめを開いている間に選んでいたクーポンが外れたら、使わない注文になることを、その中だけに出す", async () => {
    const { rerender } = renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await open();
    rerender(treeOf({ coupons: [] }));

    const dialog = within(screen.getByRole("alertdialog"));

    expect(dialog.getByText("選んでいたクーポンは外れました。")).toBeVisible();
    expect(
      dialog.getByText("このまま確定すると、クーポンを使わない注文になります。"),
    ).toBeVisible();
    expect(screen.getAllByText("選んでいたクーポンは外れました。")).toHaveLength(1);

    await userEvent.click(dialog.getByRole("button", { name: "確認へ戻る" }));

    expect(screen.getByText("選んでいたクーポンは外れました。")).toBeVisible();
  });

  it("確かめを開いている間に買う中身が変わったら、閉じて、開いた操作へ focus を返す", async () => {
    const { rerender } = render(treeOf());

    await open();
    rerender(treeOf({ lines: REPRICED }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "注文を確定する" })).toHaveFocus(),
    );
    expect(placeOrderAnswer).not.toHaveBeenCalled();
  });

  it("確かめを開いている間に取り直しても、買う中身が同じなら閉じない", async () => {
    const { rerender } = render(treeOf());

    await open();
    rerender(treeOf({ lines: PARTIALLY_ORDERABLE_CART.lines.map((line) => ({ ...line })) }));

    expect(screen.getByRole("alertdialog")).toBeVisible();
  });

  it("変わった中身が確定の拒否より先に届いて閉じても、focus を理由に置く", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(idleActionState());
    const { rerender } = render(treeOf());

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    // focus の自動の復帰は、確かめが外れた後のタイマーで走る。
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    rerender(treeOf({ lines: REPRICED }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () => response.resolve(refusedByChanges()));
    act(() => vi.runAllTimers());

    expect(noticeOf("在庫か価格が変わりました。")).toHaveFocus();
  });

  it("送信の記録で止まったら、確かめを閉じて、止めた理由を画面に出す", async () => {
    render(
      <OrderStage
        actions={recordedActions(placeOrderAnswer, { stoppedBy: stoppedReply("collided") })}
      >
        <PlaceOrderStateProvider coupons={[]} lines={PARTIALLY_ORDERABLE_CART.lines}>
          <PriceChangeConfirm changedNames={NAMES} orderable />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(
      await screen.findByText("ほかの画面と同時に送ろうとしたため、送っていません。"),
    ).toBeVisible();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(placeOrderAnswer).not.toHaveBeenCalled();
  });

  it("止まるときに確かめの中の別の操作へ移っていても、理由へ focus を移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    act(() => screen.getByRole("button", { name: "確認へ戻る" }).focus());
    await act(async () => response.resolve(stoppedByChanges()));

    await waitFor(() => expect(screen.getByRole("alert").parentElement).toHaveFocus());
  });

  it("違いで止まった後も、もう一度確かめを開いて送れる", async () => {
    placeOrderAnswer.mockImplementation(async () => stoppedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("新しい内容を確かめてください。");
    await open();

    expect(screen.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
  });

  it("違いで止まった後の送信が別の失敗になったら、確かめを開いたまま中に理由を出す", async () => {
    placeOrderAnswer.mockResolvedValueOnce(stoppedByChanges());
    placeOrderAnswer.mockResolvedValueOnce(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("新しい内容を確かめてください。");
    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    const dialog = screen.getByRole("alertdialog");

    expect(await within(dialog).findByText("いまは確定できません。")).toBeVisible();
    expect(screen.queryByText("新しい内容を確かめてください。")).not.toBeInTheDocument();
  });

  it("違いで止まった後に開き直した確かめから戻ったら、開いた操作へ focus を返す", async () => {
    placeOrderAnswer.mockImplementation(async () => stoppedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("新しい内容を確かめてください。");
    await open();
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "注文を確定する" })).toHaveFocus(),
    );
  });

  it("それ以外の失敗では、確かめを開いたまま中に理由を出す", async () => {
    placeOrderAnswer.mockResolvedValue(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(
      await within(screen.getByRole("alertdialog")).findByText("いまは確定できません。"),
    ).toBeVisible();
  });

  it("応答を待つあいだに確かめを閉じていたら、その後の失敗を画面に出す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(idleActionState());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));
    await act(async () =>
      response.resolve(
        failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
      ),
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await screen.findByText("いまは確定できません。")).toBeVisible();
  });

  it("応答を待つあいだに確かめから戻っていても、画面を取り直す失敗なら、理由へ focus を移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(idleActionState());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "注文を確定する" })).toHaveFocus(),
    );
    await act(async () => response.resolve(refusedByChanges()));

    await waitFor(() => expect(noticeOf("在庫か価格が変わりました。")).toHaveFocus());
  });

  it("確かめを閉じ終える前に画面を取り直す失敗が届いても、focus を理由から戻さない", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAnswer.mockReturnValue(response.promise);
    settle = () => response.resolve(idleActionState());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    // focus の自動の復帰は、確かめが外れた後のタイマーで走る。
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => screen.getByRole("button", { name: "確認へ戻る" }).click());

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await act(async () => response.resolve(refusedByChanges()));

    expect(noticeOf("在庫か価格が変わりました。")).toHaveFocus();

    act(() => vi.runAllTimers());

    expect(noticeOf("在庫か価格が変わりました。")).toHaveFocus();
  });

  it("確かめの中で失敗を見てから閉じたら、理由を画面にも残し、開き直したら中だけに出す", async () => {
    placeOrderAnswer.mockResolvedValue(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("いまは確定できません。");
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByText("いまは確定できません。")).toBeVisible();

    await open();

    expect(screen.getAllByText("いまは確定できません。")).toHaveLength(1);
    expect(
      within(screen.getByRole("alertdialog")).getByText("いまは確定できません。"),
    ).toBeVisible();
  });

  it("確かめから戻ったら、開いた操作へ focus を返す", async () => {
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "確認へ戻る" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "注文を確定する" })).toHaveFocus(),
    );
  });

  it("確定できる明細が無ければ、確かめを開けない", () => {
    renderConfirm(false);

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeDisabled();
  });

  it("前の注文の結果を確かめているあいだは確かめを開けず、確かめ終えたら開ける", async () => {
    const checking = Promise.withResolvers<PlaceOrderFormState>();
    settle = () => checking.resolve(failedActionState({ kind: ErrorKind.UNAVAILABLE }));
    placeOrderAnswer.mockReturnValueOnce(checking.promise);
    renderConfirm(true, openedWith(sentView()));

    await userEvent.click(screen.getByRole("button", { name: "前の注文の結果を確かめる" }));

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeDisabled();

    await act(async () => settle());
    await open();

    expect(screen.getByRole("button", { name: "はい" })).toBeEnabled();
  });

  it("確かめを開いているあいだに前の注文の結果を確かめ始めたら、「はい」も押せず、確かめ終えたら押せる", async () => {
    const checking = Promise.withResolvers<PlaceOrderFormState>();
    settle = () => checking.resolve(failedActionState({ kind: ErrorKind.UNAVAILABLE }));
    placeOrderAnswer.mockReturnValueOnce(checking.promise);
    renderConfirm(true, openedWith(sentView()));

    await open();
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { hidden: true, name: "前の注文の結果を確かめる" }),
      ),
    );

    expect(screen.getByRole("button", { name: "はい" })).toBeDisabled();

    await act(async () => settle());

    expect(screen.getByRole("button", { name: "はい" })).toBeEnabled();
  });

  it("a11y 自動検査に違反しない", async () => {
    renderConfirm();

    await open();

    expect((await axe(screen.getByRole("alertdialog"))).violations).toEqual([]);
  });
});
