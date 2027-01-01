// @vitest-environment jsdom

import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import {
  openedWith,
  recordedActions,
  sentView,
  stoppedReply,
  UNRECORDED_VIEW,
} from "@/components/recorded-submission.fixture";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { CartLine } from "@/model/cart/cart";
import { type CartCoupon, type CouponId, toCouponId } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { EARPHONE_LINE, ORDERABLE_CART, WATCH_LINE } from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import type { PlaceOrderActions, PlaceOrderFormState } from "../../../form-state";
import {
  OrderStage,
  PLACE_ORDER_ACTIONS,
  placeOrderAnswer,
  refetchedFailure,
} from "../../../order-stage.fixture";
import { usePlaceOrderSubmission } from "../place-order-submission/place-order-submission";
import { PlaceOrderStateProvider, usePlaceOrderState } from "./place-order-state";

/** 送り直しへの拒否を、サーバーが結果の分からない失敗に替えたときの文言。 */
const UNCLEAR_MESSAGE = getDefaultErrorMeta(ErrorKind.INTERNAL).message;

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
  discountAmount: 300,
};
const REJECTED_FIELD_ERROR = "このクーポンは使えなくなりました。選び直してください。";
const REJECTED_FORM_ERROR = "選んだクーポンを使えなかったため、注文は確定していません。";
const UNAVAILABLE_FORM_ERROR = "いまは確定できません。";
const CONFLICT_FORM_ERROR = "在庫が変わりました。";
const EITHER_MEANING =
  /^帯:全体の文言 前回の注文がまだ処理中か、.*在庫か価格が変わりました。.*購入履歴で確かめられます。$/;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 器から読んだものを、そのまま見える形に出す姿。名前で 2 つを見分ける。 */
function Consumer({ name }: { name: string }) {
  const { couponId, formAction, isPending, idempotencyKey } = usePlaceOrderState();
  const { formError } = usePlaceOrderSubmission();

  return (
    <form action={formAction}>
      <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
      {couponId === null ? null : <input name={COUPON_ID_FIELD} type="hidden" value={couponId} />}
      <p>{`${name}:${isPending ? "待っている" : "待っていない"}`}</p>
      <p>{`${name}:${formError ?? "理由なし"}`}</p>
      <button type="submit">{`${name} から送る`}</button>
    </form>
  );
}

/** 器から読んだクーポンの状態を、そのまま見える形に出す姿。 */
function CouponConsumer({ name }: { name: string }) {
  const { coupon, couponId, couponSelection, couponLocked } = usePlaceOrderState();
  const { couponErrors, outcomeOpen, formError } = usePlaceOrderSubmission();
  const selection = couponSelection === undefined ? "未選択" : (couponSelection ?? "使わない");
  const discount = coupon === null ? "なし" : `${coupon.id} ${coupon.discountAmount}`;

  return (
    <>
      <p>{`${name}:選択 ${selection}`}</p>
      <p>{`${name}:載せる ${couponId ?? "なし"}`}</p>
      <p>{`${name}:値引き ${discount}`}</p>
      <p>{`${name}:文言 ${couponErrors?.join(" ") ?? "なし"}`}</p>
      <p>{`${name}:選び直し ${couponLocked ? "できない" : "できる"}`}</p>
      <p>{`${name}:結果 ${outcomeOpen ? "未定" : "未定ではない"}`}</p>
      <p>{`${name}:全体の文言 ${formError ?? "なし"}`}</p>
    </>
  );
}

/** 描画が画面へ出るたびに、クーポンが外れたかを書き留める。 */
function DroppedProbe({ onCommit }: { onCommit: (dropped: boolean) => void }) {
  const { couponDropped } = usePlaceOrderState();
  useLayoutEffect(() => {
    onCommit(couponDropped);
  });

  return null;
}

/** クーポンを選び直す引き手。 */
function SelectCouponButton({ couponId, label }: { couponId: CouponId | null; label: string }) {
  const { selectCoupon } = usePlaceOrderState();
  const select = useCallback(() => selectCoupon(couponId), [selectCoupon, couponId]);

  return (
    <button type="button" onClick={select}>
      {label}
    </button>
  );
}

function unavailable(formError = UNAVAILABLE_FORM_ERROR): PlaceOrderFormState {
  return failedActionState({ formError, kind: ErrorKind.UNAVAILABLE });
}

function rejectedCoupon(): PlaceOrderFormState {
  return refetchedFailure({
    formError: REJECTED_FORM_ERROR,
    fieldErrors: { [COUPON_ID_FIELD]: [REJECTED_FIELD_ERROR] },
    kind: ErrorKind.VALIDATION,
  });
}

/** 送る操作、選び直す操作、クーポンの状態を 1 つの器に並べる。 */
function couponFlow(coupons: readonly CartCoupon[] | null) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={coupons} lines={ORDERABLE_CART.lines}>
        <Consumer name="脇" />
        <SelectCouponButton couponId={COUPON.id} label="1 枚目を選ぶ" />
        <SelectCouponButton couponId={OTHER_COUPON.id} label="2 枚目を選ぶ" />
        <CouponConsumer name="帯" />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

function renderCouponFlow(coupons: readonly CartCoupon[] | null = [COUPON, OTHER_COUPON]) {
  return render(couponFlow(coupons));
}

/** 器から読んだ違いと、確定できるかを、そのまま見える形に出す姿。 */
function ChangesConsumer() {
  const { lineChanges, orderable } = usePlaceOrderState();
  const changes = lineChanges.map((change) => `${change.kind} ${change.name}`).join("、");

  return (
    <>
      <p>{`違い ${changes === "" ? "なし" : changes}`}</p>
      <p>{`確定 ${orderable ? "できる" : "できない"}`}</p>
    </>
  );
}

function changesFlow(lines: readonly CartLine[]) {
  return (
    <OrderStage>
      <PlaceOrderStateProvider coupons={[]} lines={lines}>
        <Consumer name="脇" />
        <ChangesConsumer />
      </PlaceOrderStateProvider>
    </OrderStage>
  );
}

function stopped(): PlaceOrderFormState {
  return { status: "error", formError: "変わりました", contentChanged: true };
}

/** 器が次の送信に載せる鍵の欄を引く。 */
function keyInput(container: HTMLElement) {
  return container.querySelector(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`);
}

/** 器が次の送信に載せる鍵を読む。 */
function currentKey(container: HTMLElement) {
  return keyInput(container)?.getAttribute("value") ?? "";
}

/** 確定の送信のうち、0 始まりで call 番目に載った鍵を読む。 */
function sentKey(call: number) {
  return String(placeOrderAnswer.mock.calls[call]?.[0].get(IDEMPOTENCY_KEY_FIELD));
}

/** 確定の送信のうち、0 始まりで call 番目に載ったクーポンを読む。 */
function sentCoupon(call: number) {
  return placeOrderAnswer.mock.calls[call]?.[0].get(COUPON_ID_FIELD);
}

async function click(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

beforeEach(() => {
  placeOrderAnswer.mockReset();
  placeOrderAnswer.mockResolvedValue(succeededActionState("PURCHASE-CODE"));
});

let settlePending: (() => void) | undefined;

/** 応答を返さないまま待たせる送信。後片付けで必ず返す。 */
function pendingAction(): Promise<PlaceOrderFormState> {
  const { promise, resolve } = Promise.withResolvers<PlaceOrderFormState>();
  settlePending = () => resolve(succeededActionState("PURCHASE-CODE"));

  return promise;
}

afterEach(async () => {
  await act(async () => settlePending?.());
  settlePending = undefined;
});

describe("PlaceOrderStateProvider", () => {
  it("mount のときに作った鍵を、器の中のどの姿へも同じ値で配る", () => {
    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <Consumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    const keys = [...container.querySelectorAll(`input[name="${IDEMPOTENCY_KEY_FIELD}"]`)].map(
      (input) => input.getAttribute("value"),
    );

    expect(keys).toEqual([expect.stringMatching(UUID_V7), keys[0]]);
  });

  it("組み直された画面で描き直しても、mount のときに作った鍵を配り続ける", () => {
    const { container, rerender } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);

    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(first).toMatch(UUID_V7);
    expect(keyInput(container)).toHaveValue(first);
  });

  it("片方の姿から送った失敗を、もう片方の姿も読む", async () => {
    placeOrderAnswer.mockResolvedValue(failedActionState({ formError: "在庫が変わりました。" }));

    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <Consumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "帯 から送る" }));

    expect(await screen.findByText("脇:在庫が変わりました。")).toBeVisible();
    expect(screen.getByText("帯:在庫が変わりました。")).toBeVisible();
  });

  it("片方の姿から送っているあいだ、もう片方の姿も待っている", async () => {
    placeOrderAnswer.mockReturnValue(pendingAction());

    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <Consumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "帯 から送る" }));

    expect(await screen.findByText("脇:待っている")).toBeVisible();
    expect(screen.getByText("帯:待っている")).toBeVisible();
  });

  it("続けて確定を送っても 1 回目だけを送り、結果が定まらなければ同じ鍵で送り直させる", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(failedActionState({ kind: ErrorKind.UNAVAILABLE }))
      .mockResolvedValue(refetchedFailure({ formError: null, kind: ErrorKind.CONFLICT }));

    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <Consumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    await act(async () => {
      for (const form of container.querySelectorAll("form")) {
        form.requestSubmit();
      }
    });

    expect(placeOrderAnswer).toHaveBeenCalledOnce();

    await userEvent.click(screen.getByRole("button", { name: "帯 から送る" }));

    expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
    expect(sentKey(1)).toBe(sentKey(0));
  });

  it("前の注文の結果を確かめているあいだは確定を送らず、確かめ終えたら送る", async () => {
    const checking = Promise.withResolvers<PlaceOrderFormState>();
    settlePending = () => checking.resolve(unavailable());
    placeOrderAnswer.mockReturnValueOnce(checking.promise);

    const { container } = render(
      <OrderStage opened={openedWith(sentView())}>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await click("前の注文の結果を確かめる");

    expect(placeOrderAnswer).toHaveBeenCalledOnce();

    await click("脇 から送る");

    expect(placeOrderAnswer).toHaveBeenCalledOnce();

    await act(async () => checking.resolve(unavailable()));
    const key = currentKey(container);
    await click("脇 から送る");

    expect(placeOrderAnswer).toHaveBeenCalledTimes(2);
    expect(sentKey(1)).toBe(key);
  });

  it("前の注文を終わらせる返事を待つあいだは確定を送らず、終わったら送る", async () => {
    const ending = Promise.withResolvers<Awaited<ReturnType<PlaceOrderActions["end"]>>>();
    settlePending = () => ending.resolve({ status: "ended", view: UNRECORDED_VIEW });

    render(
      <OrderStage
        actions={{ ...PLACE_ORDER_ACTIONS, end: () => ending.promise }}
        opened={openedWith(sentView())}
      >
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await click("確かめたので、新しく始める");
    await click("脇 から送る");

    expect(placeOrderAnswer).not.toHaveBeenCalled();

    await act(async () => settlePending?.());
    await click("脇 から送る");

    expect(placeOrderAnswer).toHaveBeenCalledOnce();
  });

  it("片方の姿で選んだクーポンを、もう片方の姿も読む", async () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="脇で選ぶ" />
          <CouponConsumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "脇で選ぶ" }));

    expect(screen.getByText(`帯:載せる ${COUPON.id}`)).toBeVisible();
  });

  it("a11y 自動検査に違反しない。包んだだけで支援技術への見え方を変えない", async () => {
    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});

describe("usePlaceOrderState", () => {
  // ----- まだ送っていないとき -----
  it("まだ送っていないあいだは、待っておらず理由も持たない", () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(screen.getByText("脇:待っていない")).toBeVisible();
    expect(screen.getByText("脇:理由なし")).toBeVisible();
  });

  it("まだ送っていないあいだは、クーポンを選び直せてフォーム全体の文言も持たない", () => {
    renderCouponFlow();

    expect(screen.getByText("帯:選び直し できる")).toBeVisible();
    expect(screen.getByText("帯:結果 未定ではない")).toBeVisible();
    expect(screen.getByText("帯:全体の文言 なし")).toBeVisible();
  });

  // ----- まだ選んでいないとき -----
  it("まだ選んでいないあいだは、クーポンを載せず選択も持たない", () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(screen.getByText("脇:選択 未選択")).toBeVisible();
    expect(screen.getByText("脇:載せる なし")).toBeVisible();
    expect(screen.getByText("脇:値引き なし")).toBeVisible();
  });

  // ----- クーポンを選んだとき -----
  it("選んだクーポンを、候補に並ぶ値引き額ごと読む", async () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON, OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={OTHER_COUPON.id} label="クーポンを選ぶ" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));

    expect(screen.getByText(`脇:載せる ${OTHER_COUPON.id}`)).toBeVisible();
    expect(screen.getByText(`脇:値引き ${OTHER_COUPON.id} 300`)).toBeVisible();
  });

  it("使わないを選ぶと、使わない選択を持ちクーポンを載せない", async () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <SelectCouponButton couponId={null} label="使わないを選ぶ" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    await userEvent.click(screen.getByRole("button", { name: "使わないを選ぶ" }));

    expect(screen.getByText("脇:選択 使わない")).toBeVisible();
    expect(screen.getByText("脇:載せる なし")).toBeVisible();
    expect(screen.getByText("脇:値引き なし")).toBeVisible();
  });

  it("選んだクーポンが候補から消えたら、クーポンを載せず値引きも読まない", async () => {
    const { rerender } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON, OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));
    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(screen.getByText("脇:載せる なし")).toBeVisible();
    expect(screen.getByText("脇:値引き なし")).toBeVisible();
  });

  it("候補を読めなかったときは、選んでもクーポンを載せず値引きも読まない", async () => {
    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={null} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));

    expect(screen.getByText("脇:選択 未選択")).toBeVisible();
    expect(screen.getByText("脇:載せる なし")).toBeVisible();
    expect(screen.getByText("脇:値引き なし")).toBeVisible();
  });

  it("選んだクーポンが候補から消えたら、選択も手放す", async () => {
    const { rerender } = renderCouponFlow();

    await click("1 枚目を選ぶ");
    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <CouponConsumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(screen.getByText("帯:選択 未選択")).toBeVisible();
  });

  it("選んだクーポンが候補から消えたら、消えたのと同じ描画で外れたことを読む", async () => {
    const seen: boolean[] = [];
    const record = (dropped: boolean) => seen.push(dropped);
    const treeWith = (coupons: readonly CartCoupon[]) => (
      <OrderStage>
        <PlaceOrderStateProvider coupons={coupons} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <DroppedProbe onCommit={record} />
        </PlaceOrderStateProvider>
      </OrderStage>
    );
    const { rerender } = render(treeWith([COUPON, OTHER_COUPON]));
    await click("クーポンを選ぶ");
    seen.length = 0;
    rerender(treeWith([OTHER_COUPON]));

    expect(seen[0]).toBe(true);
    expect(seen.at(-1)).toBe(true);
  });

  it("別の画面で注文が成立していて止まった後に、選んだクーポンが候補から消えたら、止めた注文を続けさせない", async () => {
    const actions = recordedActions(placeOrderAnswer, { stoppedBy: stoppedReply("outdated") });
    const treeWith = (coupons: readonly CartCoupon[]) => (
      <OrderStage actions={actions}>
        <PlaceOrderStateProvider coupons={coupons} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <Consumer name="脇" />
          <CouponConsumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>
    );
    const { rerender } = render(treeWith([COUPON, OTHER_COUPON]));
    await click("クーポンを選ぶ");
    await click("脇 から送る");

    expect(screen.getByRole("button", { name: "それでも注文する" })).toBeVisible();

    rerender(treeWith([OTHER_COUPON]));

    expect(screen.queryByRole("button", { name: "それでも注文する" })).not.toBeInTheDocument();
    expect(screen.getByText("帯:載せる なし")).toBeVisible();
  });

  it("消えたクーポンが候補に戻っても、選んだ状態には戻さない", async () => {
    const { rerender } = renderCouponFlow();

    await click("1 枚目を選ぶ");
    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <CouponConsumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    rerender(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON, OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <CouponConsumer name="帯" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );

    expect(screen.getByText("帯:選択 未選択")).toBeVisible();
    expect(screen.getByText("帯:載せる なし")).toBeVisible();
  });

  it("クーポンを選び直しても、配る鍵は変えない", async () => {
    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <SelectCouponButton couponId={COUPON.id} label="クーポンを選ぶ" />
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);
    expect(first).toMatch(UUID_V7);

    await userEvent.click(screen.getByRole("button", { name: "クーポンを選ぶ" }));

    expect(keyInput(container)).toHaveValue(first);
  });

  // ----- 確定が拒まれたとき -----
  it("確定がクーポンを名指しして拒んだら、その文言を読む", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));

    expect(await screen.findByText(`脇:文言 ${REJECTED_FIELD_ERROR}`)).toBeVisible();
  });

  it("確定がクーポンを名指しして拒んだら、次の送信を別の鍵で送る", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);

    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText(`脇:文言 ${REJECTED_FIELD_ERROR}`);

    expect(keyInput(container)).not.toHaveValue(first);
    expect(keyInput(container)).toHaveAttribute("value", expect.stringMatching(UUID_V7));
  });

  it("確定が衝突で拒まれたら、次の送信を別の鍵で送る", async () => {
    placeOrderAnswer.mockResolvedValue(
      refetchedFailure({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT }),
    );

    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);

    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText("脇:在庫が変わりました。");

    expect(keyInput(container)).not.toHaveValue(first);
    expect(keyInput(container)).toHaveAttribute("value", expect.stringMatching(UUID_V7));
  });

  it("確定先が応じられなかった失敗では、送り直しても同じ鍵のまま", async () => {
    placeOrderAnswer.mockResolvedValue(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );

    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);
    expect(first).toMatch(UUID_V7);

    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText("脇:いまは確定できません。");

    expect(keyInput(container)).toHaveValue(first);
  });

  it("分類を持たない失敗では、送り直しても同じ鍵のまま", async () => {
    placeOrderAnswer.mockResolvedValue(failedActionState({ formError: "在庫が変わりました。" }));

    const { container } = render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    const first = currentKey(container);
    expect(first).toMatch(UUID_V7);

    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText("脇:在庫が変わりました。");

    expect(keyInput(container)).toHaveValue(first);
  });

  it("拒まれた後にクーポンを選び直すと、クーポンの文言を消す", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON, OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <SelectCouponButton couponId={OTHER_COUPON.id} label="選び直す" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText(`脇:文言 ${REJECTED_FIELD_ERROR}`);
    await userEvent.click(screen.getByRole("button", { name: "選び直す" }));

    expect(screen.getByText("脇:文言 なし")).toBeVisible();
  });

  it("選び直した後に送って再び拒まれたら、クーポンの文言をまた読む", async () => {
    placeOrderAnswer.mockImplementation(async () => rejectedCoupon());

    render(
      <OrderStage>
        <PlaceOrderStateProvider coupons={[COUPON, OTHER_COUPON]} lines={ORDERABLE_CART.lines}>
          <Consumer name="脇" />
          <SelectCouponButton couponId={OTHER_COUPON.id} label="選び直す" />
          <CouponConsumer name="脇" />
        </PlaceOrderStateProvider>
      </OrderStage>,
    );
    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));
    await screen.findByText(`脇:文言 ${REJECTED_FIELD_ERROR}`);
    await userEvent.click(screen.getByRole("button", { name: "選び直す" }));
    await screen.findByText("脇:文言 なし");
    await userEvent.click(screen.getByRole("button", { name: "脇 から送る" }));

    expect(await screen.findByText(`脇:文言 ${REJECTED_FIELD_ERROR}`)).toBeVisible();
  });

  it("確定がクーポンを名指しして拒んだ後は、クーポンを選び直せる", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:文言 ${REJECTED_FIELD_ERROR}`);
    await click("2 枚目を選ぶ");

    expect(screen.getByText("帯:選び直し できる")).toBeVisible();
    expect(screen.getByText(`帯:選択 ${OTHER_COUPON.id}`)).toBeVisible();
  });

  it("確定が拒まれたら、フォーム全体の文言を読む", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    renderCouponFlow();
    await click("脇 から送る");

    expect(await screen.findByText(`帯:全体の文言 ${REJECTED_FORM_ERROR}`)).toBeVisible();
  });

  it("拒まれた後にクーポンを選び直すと、フォーム全体の文言を消す", async () => {
    placeOrderAnswer.mockResolvedValue(rejectedCoupon());

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${REJECTED_FORM_ERROR}`);
    await click("2 枚目を選ぶ");

    expect(screen.getByText("帯:全体の文言 なし")).toBeVisible();
  });

  it("選び直した後に送って再び拒まれたら、フォーム全体の文言をまた読む", async () => {
    placeOrderAnswer.mockImplementation(async () => rejectedCoupon());

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${REJECTED_FORM_ERROR}`);
    await click("2 枚目を選ぶ");
    await screen.findByText("帯:全体の文言 なし");
    await click("脇 から送る");

    expect(await screen.findByText(`帯:全体の文言 ${REJECTED_FORM_ERROR}`)).toBeVisible();
  });

  it("分類を持たない失敗の後は、クーポンを選び直せる", async () => {
    placeOrderAnswer.mockResolvedValue(failedActionState({ formError: "在庫が変わりました。" }));

    renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText("帯:全体の文言 在庫が変わりました。");
    await click("2 枚目を選ぶ");

    expect(screen.getByText("帯:選び直し できる")).toBeVisible();
    expect(screen.getByText("帯:結果 未定ではない")).toBeVisible();
    expect(screen.getByText(`帯:選択 ${OTHER_COUPON.id}`)).toBeVisible();
  });

  it("衝突で拒まれた後にクーポンを選び直しても、フォーム全体の文言を残す", async () => {
    placeOrderAnswer.mockResolvedValue(
      refetchedFailure({ formError: CONFLICT_FORM_ERROR, kind: ErrorKind.CONFLICT }),
    );

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${CONFLICT_FORM_ERROR}`);
    await click("2 枚目を選ぶ");

    expect(screen.getByText(`帯:選択 ${OTHER_COUPON.id}`)).toBeVisible();
    expect(screen.getByText(`帯:全体の文言 ${CONFLICT_FORM_ERROR}`)).toBeVisible();
    expect(screen.getByText(`脇:${CONFLICT_FORM_ERROR}`)).toBeVisible();
  });

  // ----- 確定の結果が定まらないとき -----
  it("結果が定まらない失敗のあとの送り直しが続けて衝突しても、どちらとも読める文言を出し、同じ鍵のままクーポンを選び直させない", async () => {
    const conflicted = (): PlaceOrderFormState =>
      refetchedFailure({ formError: CONFLICT_FORM_ERROR, kind: ErrorKind.CONFLICT });

    placeOrderAnswer
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(conflicted())
      .mockResolvedValueOnce(conflicted());

    renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    await click("脇 から送る");

    expect(await screen.findByText(EITHER_MEANING)).toBeVisible();
    expect(screen.getByText("帯:結果 未定")).toBeVisible();

    await click("2 枚目を選ぶ");

    expect(screen.getByText(`帯:載せる ${COUPON.id}`)).toBeVisible();

    await click("脇 から送る");
    await screen.findByText("脇:待っていない");

    expect(placeOrderAnswer).toHaveBeenCalledTimes(3);
    expect(screen.getByText(EITHER_MEANING)).toBeVisible();
    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
    expect(screen.getByText(`帯:載せる ${COUPON.id}`)).toBeVisible();

    await click("脇 から送る");

    expect(placeOrderAnswer).toHaveBeenCalledTimes(4);
    expect([sentKey(1), sentKey(2), sentKey(3)]).toEqual([sentKey(0), sentKey(0), sentKey(0)]);
    expect([0, 1, 2, 3].map(sentCoupon)).toEqual([COUPON.id, COUPON.id, COUPON.id, COUPON.id]);
  });

  it("結果が定まらない失敗のあとに分類を持たない失敗が返っても、結果は未定のままで、返った文言をそのまま出す", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(failedActionState({ formError: "金額が変わりました。" }));

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    await click("脇 から送る");

    expect(await screen.findByText("帯:全体の文言 金額が変わりました。")).toBeVisible();
    expect(screen.getByText("帯:結果 未定")).toBeVisible();
    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
  });

  it("確定先が応じられなかったら、結果が未定でクーポンを選び直せないと読む", async () => {
    placeOrderAnswer.mockResolvedValue(unavailable());

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);

    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
    expect(screen.getByText("帯:結果 未定")).toBeVisible();
  });

  it("確定先が応じられなかった後は、選び直そうとしても選択を変えない", async () => {
    placeOrderAnswer.mockResolvedValue(unavailable());

    renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    await click("2 枚目を選ぶ");

    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();
    expect(screen.getByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`)).toBeVisible();
  });

  it("結果の定まらない失敗の後に同じ鍵で送り直して拒まれても、選び直せないまま同じ鍵を保ち、終わらせた後は別の鍵で送る", async () => {
    placeOrderAnswer.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(rejectedCoupon());

    const { container } = renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNCLEAR_MESSAGE}`);

    expect(sentKey(0)).toMatch(UUID_V7);
    expect(sentKey(1)).toBe(sentKey(0));
    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
    expect(screen.getByText("帯:結果 未定")).toBeVisible();
    expect(keyInput(container)).toHaveValue(sentKey(0));

    await click("確かめたので、新しく始める");

    expect(screen.getByText("帯:選び直し できる")).toBeVisible();
    expect(screen.getByText("帯:結果 未定ではない")).toBeVisible();
    expect(keyInput(container)).not.toHaveValue(sentKey(0));
    expect(keyInput(container)).toHaveAttribute("value", expect.stringMatching(UUID_V7));

    await click("2 枚目を選ぶ");

    expect(screen.getByText(`帯:選択 ${OTHER_COUPON.id}`)).toBeVisible();
  });

  it("結果の定まらない失敗の後に送り直して再び定まらなかったら、選び直せないまま同じ鍵を保つ", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(unavailable("まだ確定できません。"));

    const { container } = renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    await click("脇 から送る");
    await screen.findByText("帯:全体の文言 まだ確定できません。");
    await click("2 枚目を選ぶ");

    expect(sentKey(0)).toMatch(UUID_V7);
    expect(sentKey(1)).toBe(sentKey(0));
    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
    expect(screen.getByText("帯:結果 未定")).toBeVisible();
    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();
    expect(keyInput(container)).toHaveValue(sentKey(0));
  });

  it("結果の定まらない失敗の後に候補から選んだクーポンが消えても、選択を保ち載せ続ける", async () => {
    placeOrderAnswer.mockResolvedValue(unavailable());

    const { rerender } = renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    rerender(couponFlow([OTHER_COUPON]));

    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();
    expect(screen.getByText(`帯:載せる ${COUPON.id}`)).toBeVisible();
    expect(screen.getByText("帯:値引き なし")).toBeVisible();
  });

  it("結果の定まらない失敗の後に候補を読めなくなっても、選択を保ち載せ続ける", async () => {
    placeOrderAnswer.mockResolvedValue(unavailable());

    const { rerender } = renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    rerender(couponFlow(null));

    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();
    expect(screen.getByText(`帯:載せる ${COUPON.id}`)).toBeVisible();
    expect(screen.getByText("帯:値引き なし")).toBeVisible();
  });

  it("候補から消えたクーポンを保ったまま送り直して拒まれても選択を保ち、終わらせたら手放す", async () => {
    placeOrderAnswer.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(rejectedCoupon());

    const { rerender } = renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNAVAILABLE_FORM_ERROR}`);
    rerender(couponFlow([OTHER_COUPON]));
    await click("脇 から送る");
    await screen.findByText(`帯:全体の文言 ${UNCLEAR_MESSAGE}`);

    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();

    await click("確かめたので、新しく始める");

    expect(screen.getByText("帯:選び直し できる")).toBeVisible();
    expect(screen.getByText("帯:選択 未選択")).toBeVisible();
    expect(screen.getByText("帯:載せる なし")).toBeVisible();
  });

  // ----- 見せた内容との違いで止まったとき -----
  it("止まる前は、明細が変わっても違いを持たない", () => {
    const { rerender } = render(changesFlow(ORDERABLE_CART.lines));
    rerender(changesFlow([WATCH_LINE]));

    expect(screen.getByText("違い なし")).toBeVisible();
    expect(screen.getByText("確定 できる")).toBeVisible();
  });

  it("止まったら、送ったときの明細といまの明細の違いを、送ったときの名前で読む", async () => {
    placeOrderAnswer.mockResolvedValue(stopped());

    const { rerender } = render(changesFlow(ORDERABLE_CART.lines));
    await click("脇 から送る");
    await screen.findByText("脇:変わりました");
    rerender(changesFlow([WATCH_LINE]));

    expect(screen.getByText(`違い removed ${EARPHONE_LINE.name}`)).toBeVisible();
  });

  it("取り直した画面から送ってまた止まったら、その画面が見せていた明細との違いを読む", async () => {
    placeOrderAnswer.mockImplementation(async () => stopped());

    const { rerender } = render(changesFlow(ORDERABLE_CART.lines));
    await click("脇 から送る");
    await screen.findByText("脇:変わりました");
    rerender(changesFlow([WATCH_LINE]));
    await click("脇 から送る");

    expect(await screen.findByText("違い なし")).toBeVisible();

    rerender(changesFlow([EARPHONE_LINE]));

    expect(
      screen.getByText(`違い removed ${WATCH_LINE.name}、added ${EARPHONE_LINE.name}`),
    ).toBeVisible();
  });

  it("買える明細が無ければ、確定できないと読む", () => {
    render(changesFlow([{ ...WATCH_LINE, issues: ["outOfStock"] }]));

    expect(screen.getByText("確定 できない")).toBeVisible();
  });

  // ----- 送っているあいだ -----
  it("送っているあいだは、結果が未定ではなくクーポンを選び直せないと読む", async () => {
    placeOrderAnswer.mockReturnValue(pendingAction());

    renderCouponFlow();
    await click("脇 から送る");
    await screen.findByText("脇:待っている");

    expect(screen.getByText("帯:選び直し できない")).toBeVisible();
    expect(screen.getByText("帯:結果 未定ではない")).toBeVisible();
  });

  it("送っているあいだは、選び直そうとしても選択を変えない", async () => {
    placeOrderAnswer.mockReturnValue(pendingAction());

    renderCouponFlow();
    await click("1 枚目を選ぶ");
    await click("脇 から送る");
    await screen.findByText("脇:待っている");
    await click("2 枚目を選ぶ");

    expect(screen.getByText(`帯:選択 ${COUPON.id}`)).toBeVisible();
  });

  // ----- 器の外で読んだとき -----
  it("器の外で読もうとしたら、その場で落とす", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => render(<Consumer name="器の外" />)).toThrow(
      "PlaceOrderStateProvider の外で確定の送信状態を読もうとしました",
    );

    vi.restoreAllMocks();
  });
});
