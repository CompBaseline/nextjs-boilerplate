// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { axe } from "vitest-axe";

import { hideableArea } from "@/components/personal-layer.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import type { CartLine } from "@/model/cart/cart";
import { type CartCoupon, type CouponId, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "../../../form-fields";
import type { PlaceOrderFormState } from "../../../form-state";
import { OrderStage, placeOrderAnswer } from "../../../order-stage.fixture";
import { encodeShownLines } from "../../../shown-lines";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PlaceOrderForm } from "./place-order-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUPON: CartCoupon = {
  id: toCouponId("0193a1c0-0001-7000-8000-000000000001"),
  discount: { kind: "flat", value: "5.00" },
  scopeKind: "all",
  discountAmount: 500,
  expiresAt: new Date("2027-06-30T14:59:59Z"),
};

/** 送信の状態は器が持つ。描き直せるよう、器ごと組み立てる。 */
function renderForm(orderable = true) {
  return render(
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm orderable={orderable} />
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

function renderWithCoupon() {
  return render(
    <OrderStage>
      <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
        <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
        <SelectCouponButton couponId={null} label="使わないを選ぶ" />
        <PlaceOrderForm orderable />
      </PlaceOrderStateProvider>
    </OrderStage>,
  );
}

/** 金額の確かめを開いた姿の代わり。 */
function OpenCheck() {
  const { setPriceCheckOpen } = usePlaceOrderState();
  const open = useCallback(() => setPriceCheckOpen(true), [setPriceCheckOpen]);

  return (
    <button onClick={open} type="button">
      金額を確かめる
    </button>
  );
}

/** 開いた確かめと、それに替わる確定の form のどちらかを描く木。 */
function checkedTreeOf(isReplaced: boolean) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        {isReplaced ? <PlaceOrderForm orderable /> : <OpenCheck />}
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

/** 確かめを開き、中身を隠したまま、確定の form に替える。 */
async function replaceWhileHidden() {
  const { hide, show, wrapper } = hideableArea();
  const { rerender } = render(checkedTreeOf(false), { wrapper });
  await userEvent.click(screen.getByRole("button", { name: "金額を確かめる" }));
  act(hide);
  rerender(checkedTreeOf(true));

  return { show };
}

const STOPPED: PlaceOrderFormState = {
  status: "error",
  formError: "新しい内容を確かめてください。",
  contentChanged: true,
};

function formWith(lines: readonly CartLine[]) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={lines}>
        <PlaceOrderForm orderable />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

async function press() {
  await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

/** 確定の送信のうち、0 始まりで call 番目に載った中身。 */
function sent(call: number): [string, FormDataEntryValue][] {
  return [...(placeOrderAnswer.mock.calls[call]?.[0] ?? [])];
}

/** 送信の中身のうち、画面で見せた明細の値。重複も残す。 */
function linesIn(entries: readonly [string, FormDataEntryValue][]) {
  return entries.filter(([name]) => name === SHOWN_LINES_FIELD).map(([, value]) => value);
}

/** 確定の送信のうち、0 始まりで call 番目に載った鍵。 */
function sentKey(call: number) {
  return placeOrderAnswer.mock.calls[call]?.[0].get(IDEMPOTENCY_KEY_FIELD);
}

/** いま画面にある欄に載っている鍵を、並び順に返す。 */
function keysIn(container: HTMLElement): string[] {
  return [
    ...container.querySelectorAll<HTMLInputElement>(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`),
  ].map((field) => field.value);
}

/**
 * サーバーが描いた HTML から始める。画面と同じく、1 つの器に確定の form を 2 つ置く。
 * アプリの React に揃え、hydration のあいだ鍵の欄を書かせない。
 */
function hydrateServed() {
  const tree = (
    <OrderStage>
      <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
        <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
        <PlaceOrderForm orderable />
        <PlaceOrderForm orderable />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
  const container = document.createElement("div");
  const markup = renderToString(tree);
  container.append(...new DOMParser().parseFromString(markup, "text/html").body.childNodes);
  document.body.append(container);
  const served = keysIn(container);
  const servedLines = [
    ...container.querySelectorAll<HTMLInputElement>(`input[name="${SHOWN_LINES_FIELD}"]`),
  ].map((field) => field.value);
  const fields = container.querySelectorAll(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`);

  for (const field of fields) {
    Object.defineProperty(field, "defaultValue", { configurable: true, set: () => undefined });
  }

  render(tree, { container, hydrate: true });

  for (const field of fields) {
    Reflect.deleteProperty(field, "defaultValue");
  }

  return { container, served, servedLines };
}

beforeEach(() => {
  placeOrderAnswer.mockReset();
  placeOrderAnswer.mockResolvedValue(idleActionState());
});

describe("PlaceOrderForm", () => {
  it("確定の操作を出す", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeEnabled();
  });

  it("器が mount のときに作った鍵を送信へ載せる", () => {
    const { container } = renderForm();

    expect(
      container.querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)?.getAttribute("value"),
    ).toMatch(UUID);
  });

  it("画面で見せた明細を、サーバーが描いた HTML に載せ、つながった後はどちらの form からもそのまま送る", async () => {
    const { servedLines } = hydrateServed();
    const shown = encodeShownLines(ORDERABLE_CART.lines);

    expect(servedLines).toEqual([shown, shown]);

    const [first, second] = screen.getAllByRole("button", { name: "注文を確定する" });
    if (first === undefined || second === undefined) throw new Error("確定の操作が 2 つ無い");
    await userEvent.click(first);
    await userEvent.click(second);

    expect([sent(0), sent(1)].map(linesIn)).toEqual([[shown], [shown]]);
  });

  it("サーバーが描いた画面では、描き直しても HTML に載った鍵を保つ", async () => {
    const { container, served } = hydrateServed();

    await userEvent.setup().click(screen.getByRole("button", { name: "クーポンを選ぶ" }));

    expect(served).toEqual([expect.stringMatching(UUID), served[0]]);
    expect(keysIn(container)).toEqual(served);
  });

  it("サーバーが描いた HTML では、form の送信先をページごとの POST にしない", () => {
    const markup = renderToString(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <PlaceOrderForm orderable />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(markup).toContain("<form");
    expect(markup).not.toContain('method="POST"');
  });

  it("組み直された画面で描き直しても、送信へ載せる鍵は変えない", () => {
    const { container, rerender } = renderForm();
    const first = container
      .querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)
      ?.getAttribute("value");

    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <PlaceOrderForm orderable />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(first).toMatch(UUID);
    expect(container.querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)).toHaveValue(first);
  });

  it("クーポンを選んでいなければ、送信へクーポンを載せない", () => {
    const { container } = renderWithCoupon();

    expect(container.querySelector(`input[name="${COUPON_ID_FIELD}"]`)).not.toBeInTheDocument();
  });

  it("選んだクーポンを送信へ載せる", async () => {
    const { container } = renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));

    expect(container.querySelector(`input[name="${COUPON_ID_FIELD}"]`)).toHaveValue(COUPON.id);
  });

  it("使わないを選び直したら、送信へクーポンを載せない", async () => {
    const { container } = renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await userEvent.click(screen.getByRole("button", { name: "使わないを選ぶ" }));

    expect(container.querySelector(`input[name="${COUPON_ID_FIELD}"]`)).not.toBeInTheDocument();
  });

  it("押すと、確かめを挟まずに、画面で見せた明細と鍵だけを送る", async () => {
    renderWithCoupon();

    await userEvent.click(screen.getByRole("button", { name: "注文を確定する" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(placeOrderAnswer).toHaveBeenCalledOnce();
    expect(sent(0)).toStrictEqual([
      [IDEMPOTENCY_KEY_FIELD, expect.stringMatching(UUID)],
      [SHOWN_LINES_FIELD, encodeShownLines(ORDERABLE_CART.lines)],
    ]);
  });

  it("違いで止まった後の確定は、取り直した明細を同じ鍵で送る", async () => {
    const refetched = ORDERABLE_CART.lines.map((line) => ({ ...line, unitPrice: "24.99" }));
    placeOrderAnswer.mockResolvedValueOnce(STOPPED);

    const { rerender } = renderForm();
    await press();
    rerender(formWith(refetched));
    await press();

    expect(sent(1)).toStrictEqual([
      [IDEMPOTENCY_KEY_FIELD, sentKey(0)],
      [SHOWN_LINES_FIELD, encodeShownLines(refetched)],
    ]);
  });

  it("前の確定の結果が分からないまま違いで止まっても、次の確定は最初と同じ鍵で送る", async () => {
    const refetched = ORDERABLE_CART.lines.map((line) => ({ ...line, unitPrice: "24.99" }));
    placeOrderAnswer
      .mockResolvedValueOnce({
        status: "error",
        formError: "いまは確定できません。",
        kind: ErrorKind.UNAVAILABLE,
      })
      .mockResolvedValueOnce(STOPPED);

    const { rerender } = renderForm();
    await press();
    await press();
    rerender(formWith(refetched));
    await press();

    expect(sent(2)).toStrictEqual([
      [IDEMPOTENCY_KEY_FIELD, sentKey(0)],
      [SHOWN_LINES_FIELD, encodeShownLines(refetched)],
    ]);
  });

  it("確定できる明細が無ければ押せない", () => {
    renderForm(false);

    expect(screen.getByRole("button", { name: "注文を確定する" })).toBeDisabled();
  });

  it("隠れている間に、開いていた確かめと替わったら、見えた後に、form が focus を受ける", async () => {
    const { show } = await replaceWhileHidden();
    const form = screen.getByRole("form", { name: "注文を確定する" });
    expect(form).not.toHaveFocus();

    act(show);

    expect(form).toHaveFocus();
  });

  it("隠れている間に替わり、見えたときに focus がほかにあれば、奪わない", async () => {
    render(<input aria-label="検索" />);
    const { show } = await replaceWhileHidden();
    act(() => screen.getByLabelText("検索").focus());

    act(show);

    expect(screen.getByLabelText("検索")).toHaveFocus();
  });

  it("a11y 自動検査に違反しない", async () => {
    const { container } = renderForm();

    expect((await axe(container)).violations).toEqual([]);
  });
});
