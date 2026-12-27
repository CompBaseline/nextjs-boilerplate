// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { placeOrderAction } = vi.hoisted(() => ({ placeOrderAction: vi.fn() }));

vi.mock("../../../actions", () => ({ placeOrderAction }));

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";

import { EARPHONE_LINE, ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import type { PlaceOrderFormState } from "../../../form-state";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PlaceOrderError, PlaceOrderSubmit } from "./place-order-submit";

const LABEL = "注文を確定する";

/**
 * 送信部と失敗の表示を、実画面と同じ器の中で描く。
 *
 * 状態を props で差し込まないのは、この 2 つが読むのが器の持つ 1 つの状態だからで、差し込むと
 * 「器と繋がっているか」を確かめられなくなる。
 */
function renderSubmit({ orderable = true, fullWidth = false } = {}) {
  return render(
    <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
      <PlaceOrderForm fullWidth={fullWidth} orderable={orderable} />
    </PlaceOrderStateProvider>,
  );
}

/** 器の中で送信できる最小の姿。送信先は器が持つものをそのまま使う。 */
function PlaceOrderForm({ orderable, fullWidth }: { orderable: boolean; fullWidth: boolean }) {
  const { formAction } = usePlaceOrderState();

  return (
    <form action={formAction}>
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

function renderWithCouponChoice() {
  return render(
    <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
      <PlaceOrderForm fullWidth={false} orderable />
      <SelectNoCouponButton />
    </PlaceOrderStateProvider>,
  );
}

async function submit() {
  await userEvent.click(screen.getByRole("button", { name: LABEL }));
}

function respondWith(state: PlaceOrderFormState) {
  placeOrderAction.mockResolvedValue(state);
}

const CHANGED: PlaceOrderFormState = {
  ...failedActionState({ formError: "新しい内容を確かめてください。" }),
  lineChanges: [{ kind: "removed", productId: EARPHONE_LINE.productId }],
};

beforeEach(() => {
  placeOrderAction.mockReset();
  respondWith(succeededActionState(undefined));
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
    let settle: ((state: PlaceOrderFormState) => void) | undefined;
    placeOrderAction.mockReturnValue(
      new Promise<PlaceOrderFormState>((resolve) => {
        settle = resolve;
      }),
    );

    renderSubmit();
    await submit();

    expect(await screen.findByRole("button", { name: "注文を確定しています" })).toBeDisabled();

    settle?.(succeededActionState(undefined));
    await waitFor(() => expect(screen.getByRole("button", { name: LABEL })).toBeEnabled());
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

    await waitFor(() => expect(screen.getByRole("button", { name: LABEL })).toBeEnabled());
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

    await waitFor(() => expect(screen.getByRole("button", { name: LABEL })).toBeEnabled());
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("クーポンを名指しした拒否の後にクーポンを選び直すと、理由を消す", async () => {
    respondWith(
      failedActionState({
        formError: "クーポンを使えませんでした。",
        fieldErrors: { [COUPON_ID_FIELD]: ["このクーポンは使えなくなりました。"] },
        kind: ErrorKind.VALIDATION,
      }),
    );

    renderWithCouponChoice();
    await submit();
    await screen.findByText("クーポンを使えませんでした。");
    await userEvent.click(screen.getByRole("button", { name: "クーポンを使わない" }));

    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("衝突で拒まれた後にクーポンを選び直しても、理由を出したまま", async () => {
    respondWith(failedActionState({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT }));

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

  it("見せた内容との違いで止まったら、確定の失敗とは言わず、違いを並べる", async () => {
    respondWith(CHANGED);

    renderSubmit();
    await submit();

    expect(await screen.findByText("注文の内容が変わりました")).toBeVisible();
    expect(screen.getByText("新しい内容を確かめてください。")).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "ワイヤレスイヤホン: カートから無くなりました",
    );
    expect(screen.queryByText("注文を確定できませんでした")).not.toBeInTheDocument();
  });

  it("取り直した画面にもう無い商品も、送ったときの名前で出す", async () => {
    respondWith(CHANGED);

    const { rerender } = renderSubmit();
    await submit();
    await screen.findByText("注文の内容が変わりました");
    rerender(
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines.slice(1)}>
        <PlaceOrderForm fullWidth={false} orderable />
      </PlaceOrderStateProvider>,
    );

    expect(screen.getByRole("listitem")).toHaveTextContent(EARPHONE_LINE.name);
  });

  it("取り直した画面から送り直したら、その画面が見せていた名前で出す", async () => {
    respondWith(CHANGED);

    const { rerender } = renderSubmit();
    rerender(
      <PlaceOrderStateProvider coupons={[]} lines={[{ ...EARPHONE_LINE, name: "新しい名前" }]}>
        <PlaceOrderForm fullWidth={false} orderable />
      </PlaceOrderStateProvider>,
    );
    await submit();

    expect(await screen.findByRole("listitem")).toHaveTextContent("新しい名前");
  });

  it("名前の無い明細は、名前を表示できない商品として出す", async () => {
    respondWith(CHANGED);

    render(
      <PlaceOrderStateProvider coupons={[]} lines={[{ ...EARPHONE_LINE, name: null }]}>
        <PlaceOrderForm fullWidth={false} orderable />
      </PlaceOrderStateProvider>,
    );
    await submit();

    expect(await screen.findByRole("listitem")).toHaveTextContent("名前を表示できない商品");
  });

  it("前回の結果が分からないまま違いで止まったら、今回は送っていないことと購入履歴を案内する", async () => {
    placeOrderAction.mockResolvedValueOnce(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
    placeOrderAction.mockResolvedValueOnce(CHANGED);

    renderSubmit();
    await submit();
    await screen.findByText("いまは確定できません。");
    await submit();

    expect(await screen.findByText(/今回の注文は送っていません。購入履歴で/)).toBeVisible();
    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("カートから無くなりました");
    expect(screen.queryByText("新しい内容を確かめてください。")).not.toBeInTheDocument();
  });

  it("違いで止まったとき、focus が行き場を失っていれば理由へ移す", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAction.mockReturnValue(response.promise);

    renderWithCouponChoice();
    await submit();
    const elsewhere = screen.getByRole("button", { name: "クーポンを使わない" });
    act(() => {
      elsewhere.focus();
      elsewhere.blur();
    });
    expect(document.body).toHaveFocus();
    await act(async () => response.resolve(CHANGED));

    const reason = await screen.findByText("注文の内容が変わりました");

    expect(document.body).not.toHaveFocus();
    expect(document.activeElement).toContainElement(reason);
  });

  it("違いで止まったとき、利用者が別の操作へ移っていれば focus を奪わない", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAction.mockReturnValue(response.promise);

    renderWithCouponChoice();
    await submit();
    const elsewhere = screen.getByRole("button", { name: "クーポンを使わない" });
    act(() => elsewhere.focus());
    await act(async () => response.resolve(CHANGED));
    await screen.findByText("注文の内容が変わりました");

    expect(elsewhere).toHaveFocus();
  });

  it("違いを並べても a11y 自動検査に違反しない", async () => {
    respondWith(CHANGED);

    const { container } = renderSubmit();
    await submit();
    await screen.findByText("注文の内容が変わりました");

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
