// @vitest-environment jsdom

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useCallback, useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

const { placeOrderAction } = vi.hoisted(() => ({ placeOrderAction: vi.fn() }));

vi.mock("../../../actions", () => ({ placeOrderAction }));

import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, succeededActionState } from "@/model/action-state";
import type { CartLine } from "@/model/cart/cart";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { EARPHONE_LINE, ORDERABLE_CART } from "../../../checkout.fixture";
import { COUPON_ID_FIELD } from "../../../form-fields";
import type { PlaceOrderFormState } from "../../../form-state";
import {
  PlaceOrderStateProvider,
  usePlaceOrderState,
} from "../place-order-state/place-order-state";
import { PlaceOrderSubmission } from "../place-order-submission/place-order-submission";
import { PlaceOrderError, PlaceOrderSubmit, PlaceOrderUnreadable } from "./place-order-submit";

const LABEL = "注文を確定する";

/**
 * 送信部と失敗の表示を、実画面と同じ器の中で描く。
 *
 * 状態を props で差し込まないのは、この 2 つが読むのが器の持つ 1 つの状態だからで、差し込むと
 * 「器と繋がっているか」を確かめられなくなる。
 */
function renderSubmit({ orderable = true, fullWidth = false } = {}) {
  return render(
    <PlaceOrderSubmission>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm fullWidth={fullWidth} orderable={orderable} />
      </PlaceOrderStateProvider>
    </PlaceOrderSubmission>,
  );
}

/** 器の中で送信できる最小の姿。送信先は器が持つものをそのまま使う。 */
function PlaceOrderForm({ orderable, fullWidth }: { orderable: boolean; fullWidth: boolean }) {
  const { formAction, idempotencyKey } = usePlaceOrderState();

  return (
    <form action={formAction}>
      <input name={IDEMPOTENCY_KEY_FIELD} type="hidden" value={idempotencyKey} />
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
    <PlaceOrderSubmission>
      <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <SelectNoCouponButton />
      </PlaceOrderStateProvider>
    </PlaceOrderSubmission>,
  );
}

async function submit() {
  await userEvent.click(screen.getByRole("button", { name: LABEL }));
}

function respondWith(state: PlaceOrderFormState) {
  placeOrderAction.mockResolvedValue(state);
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
    <PlaceOrderSubmission>
      <PlaceOrderStateProvider coupons={[]} lines={lines}>
        <PlaceOrderForm fullWidth={false} orderable />
        <SelectNoCouponButton />
      </PlaceOrderStateProvider>
    </PlaceOrderSubmission>
  );
}

/** 違いで止まり、画面が取り直されたところまで進める。先に結果の定まらない失敗を挟める。 */
async function stopWith(lines: readonly CartLine[], { outcomeOpen = false } = {}) {
  if (outcomeOpen) {
    placeOrderAction.mockResolvedValueOnce(
      failedActionState({ formError: "いまは確定できません。", kind: ErrorKind.UNAVAILABLE }),
    );
  }

  placeOrderAction.mockResolvedValueOnce(stopped());
  const view = render(treeOf(ORDERABLE_CART.lines));

  if (outcomeOpen) {
    await submit();
    await screen.findByText("いまは確定できません。");
  }

  await submit();
  await screen.findByRole("alert");
  view.rerender(treeOf(lines));

  return view;
}

/** 待たせた送信に応答する。途中で落ちたケースの送信も、次のケースへ持ち越さない。 */
let settle = () => {};

beforeEach(() => {
  placeOrderAction.mockReset();
  respondWith(succeededActionState(undefined));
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
    placeOrderAction.mockReturnValue(response.promise);
    settle = () => response.resolve(succeededActionState(undefined));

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
    placeOrderAction.mockReturnValueOnce(response.promise);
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

    placeOrderAction.mockResolvedValueOnce(stopped());
    await submit();
    expect(placeOrderAction).toHaveBeenCalledTimes(2);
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
      <PlaceOrderSubmission>
        <PlaceOrderStateProvider coupons={[]} lines={ORDERABLE_CART.lines}>
          <FocusProbe onCommit={record}>
            <PlaceOrderForm fullWidth={false} orderable />
          </FocusProbe>
        </PlaceOrderStateProvider>
      </PlaceOrderSubmission>,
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
    placeOrderAction.mockReturnValue(response.promise);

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

  it("違いで止まったとき、利用者が別の操作へ移っていれば focus を奪わない", async () => {
    const response = Promise.withResolvers<PlaceOrderFormState>();
    placeOrderAction.mockReturnValue(response.promise);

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
    placeOrderAction.mockReturnValue(response.promise);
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
      <PlaceOrderSubmission>
        <PlaceOrderUnreadable />
      </PlaceOrderSubmission>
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
    respondWith(failedActionState({ formError: "在庫が変わりました。", kind: ErrorKind.CONFLICT }));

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
