// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { placeOrderAction } = vi.hoisted(() => ({ placeOrderAction: vi.fn() }));

vi.mock("../../../actions", () => ({ placeOrderAction }));

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState } from "@/model/action-state";
import { type CartCoupon, type CouponId, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { EARPHONE_LINE, ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "../../../form-fields";
import type { PlaceOrderFormState } from "../../../form-state";
import { encodeShownLines } from "../../../shown-lines";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PriceChangeConfirm } from "./price-change-confirm";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAMES = ["ノイズキャンセリングヘッドホン"];
const COUPON: CartCoupon = {
  id: toCouponId("0193a1c0-0001-7000-8000-000000000001"),
  discount: { kind: "flat", value: "5.00" },
  scopeKind: "all",
  discountAmount: 500,
  expiresAt: new Date("2027-06-30T14:59:59Z"),
};

function renderConfirm(orderable = true) {
  return render(
    <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
      <PriceChangeConfirm changedNames={NAMES} orderable={orderable} />
    </PlaceOrderStateProvider>,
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

function renderWithCoupon() {
  return render(
    <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
      <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
      <PriceChangeConfirm changedNames={NAMES} orderable />
    </PlaceOrderStateProvider>,
  );
}

/** 見せた内容との違いで止まった応答。実際と同じく、呼ぶたびに別のものを返す。 */
function stoppedByChanges(): PlaceOrderFormState {
  return {
    ...failedActionState({ formError: "新しい内容を確かめてください。" }),
    lineChanges: [{ kind: "removed", productId: EARPHONE_LINE.productId }],
  };
}

async function open() {
  await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
}

beforeEach(() => {
  placeOrderAction.mockReset();
});

describe("PriceChangeConfirm", () => {
  it("押すまで確かめを出さない", () => {
    renderConfirm();

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("押すと、金額が変わったことと対象を出す", async () => {
    renderConfirm();

    await open();

    expect(screen.getByRole("alertdialog", { name: "金額が変わっています" })).toBeVisible();
    expect(screen.getByText(NAMES[0] ?? "")).toBeVisible();
  });

  it("出口を 3 つ置く", async () => {
    renderConfirm();

    await open();

    expect(screen.getByRole("button", { name: "はい" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "確認へ戻る" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "カートを修正する" })).toHaveAttribute("href", "/cart");
  });

  it("画面で見せた明細と鍵を、確かめの中の送信へ載せる", async () => {
    renderConfirm();

    await open();

    const dialog = screen.getByRole("alertdialog");

    expect(dialog.querySelector(`input[name="${SHOWN_LINES_FIELD}"]`)).toHaveValue(
      encodeShownLines(ORDERABLE_CART.lines),
    );
    expect(
      dialog.querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)?.getAttribute("value"),
    ).toMatch(UUID);
  });

  it("選んだクーポンを、画面で見せた明細と一緒に確かめの中の送信へ載せる", async () => {
    renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await open();

    const dialog = screen.getByRole("alertdialog");

    expect(dialog.querySelector(`input[name="${COUPON_ID_FIELD}"]`)).toHaveValue(COUPON.id);
    expect(dialog.querySelector(`input[name="${SHOWN_LINES_FIELD}"]`)).toHaveValue(
      encodeShownLines(ORDERABLE_CART.lines),
    );
  });

  it("クーポンを選んでいなければ、確かめの中の送信へクーポンを載せない", async () => {
    renderWithCoupon();

    await open();

    expect(
      screen.getByRole("alertdialog").querySelector(`input[name="${COUPON_ID_FIELD}"]`),
    ).not.toBeInTheDocument();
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
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PriceChangeConfirm changedNames={NAMES} orderable />
      </PlaceOrderStateProvider>,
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
    placeOrderAction.mockImplementation(async () => stoppedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    const reason = await screen.findByText("新しい内容を確かめてください。");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(reason).toBeVisible();
    await waitFor(() => expect(document.activeElement).toContainElement(reason));
  });

  it("違いで止まった後も、もう一度確かめを開いて送れる", async () => {
    placeOrderAction.mockImplementation(async () => stoppedByChanges());
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));
    await screen.findByText("新しい内容を確かめてください。");
    await open();

    expect(screen.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(placeOrderAction).toHaveBeenCalledTimes(2);
  });

  it("違いで止まった後の送信が別の失敗になったら、確かめを開いたまま中に理由を出す", async () => {
    placeOrderAction.mockResolvedValueOnce(stoppedByChanges());
    placeOrderAction.mockResolvedValueOnce(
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

  it("それ以外の失敗では、確かめを開いたまま中に理由を出す", async () => {
    placeOrderAction.mockResolvedValue(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
    renderConfirm();

    await open();
    await userEvent.click(screen.getByRole("button", { name: "はい" }));

    expect(
      await within(screen.getByRole("alertdialog")).findByText("いまは確定できません。"),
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

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderConfirm();

    await open();

    expect((await axe(container)).violations).toEqual([]);
  });
});
