// @vitest-environment jsdom

import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { Suspense, use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";

import { openedWith } from "@/components/recorded-submission.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { CART_COUPONS, ORDERABLE_CART, PROFILE } from "@/features/checkout/checkout.fixture";
import { OrderRecord } from "@/features/checkout/confirm/ui/order-record/order-record";
import { CheckoutConfirmView } from "@/features/checkout/confirm/view";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "@/features/checkout/form-fields";
import { PLACE_ORDER_ACTIONS, placeOrderAnswer } from "@/features/checkout/order-stage.fixture";
import { encodeShownLines } from "@/features/checkout/shown-lines";
import { failedActionState } from "@/model/action-state";
import type { CartCoupon } from "@/model/coupon/coupon";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";

import { CheckoutContentBoundary } from "./content-boundary";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let failure: unknown;
let refetching: Promise<void> | undefined;
let candidates: readonly CartCoupon[];

const refresh = vi.fn();

const ROUTER: AppRouterInstance = {
  back: vi.fn(),
  bfcacheId: "0",
  experimental_gesturePush: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
  push: vi.fn(),
  refresh,
  replace: vi.fn(),
};

/** 実画面の中身。`failure` があるあいだは取り直しの失敗として投げ、`refetching` があれば届くまで待つ。 */
function Content() {
  if (refetching !== undefined) use(refetching);
  if (failure !== undefined) throw failure;

  return (
    <CheckoutConfirmView
      cart={ORDERABLE_CART}
      coupons={candidates}
      profile={PROFILE}
      reference={null}
    />
  );
}

function tree() {
  return (
    <AppRouterContext value={ROUTER}>
      <Suspense fallback={null}>
        <OrderRecord actions={PLACE_ORDER_ACTIONS} opened={openedWith()} operation="order">
          <CheckoutContentBoundary actions={PLACE_ORDER_ACTIONS}>
            <Content />
          </CheckoutContentBoundary>
        </OrderRecord>
      </Suspense>
    </AppRouterContext>
  );
}

async function confirm() {
  const aside = screen.getByRole("complementary", { name: "お支払い金額" });

  await userEvent.click(within(aside).getByRole("button", { name: "注文を確定する" }));
}

/** 確定の送信のうち、0 始まりで call 番目に載った鍵とクーポンと明細。 */
function sent(call: number) {
  const formData = placeOrderAnswer.mock.calls[call]?.[0];

  return [IDEMPOTENCY_KEY_FIELD, COUPON_ID_FIELD, SHOWN_LINES_FIELD].map((name) =>
    formData?.getAll(name),
  );
}

beforeEach(() => {
  failure = undefined;
  refetching = undefined;
  candidates = CART_COUPONS;
  refresh.mockReset();
  refresh.mockImplementation(() => {
    failure = undefined;
  });
  placeOrderAnswer.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CheckoutContentBoundary", () => {
  it("中身を読めていれば、そのまま出す", () => {
    render(tree());

    expect(screen.getByText("お届け先")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("確定の前に中身を読めなければ、生の本文を出さずに失敗と問い合わせ番号だけを出す", () => {
    failure = Object.assign(new Error("connect ECONNREFUSED"), { digest: "2741564515" });
    render(tree());

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.getByText(/2741564515/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("Error ではない値が投げられても、同じ失敗を出す", () => {
    failure = "connect ECONNREFUSED";
    render(tree());

    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.queryByText(/ECONNREFUSED/)).not.toBeInTheDocument();
  });

  it("違いで止まった後の取り直しに失敗しても結果を残し、再試行で戻った画面では、選んだクーポンが候補から消えていても選び直させず、最初と同じ中身を送る", async () => {
    placeOrderAnswer
      .mockResolvedValueOnce(failedActionState({ formError: "不明", kind: ErrorKind.UNAVAILABLE }))
      .mockResolvedValue({ status: "error", formError: "変わりました", contentChanged: true });
    const { rerender } = render(tree());
    const [, coupon] = screen.getAllByRole("radio");
    if (coupon === undefined) throw new Error("クーポンの候補が無い");
    await userEvent.click(coupon);
    await confirm();
    await screen.findAllByText("不明");
    await confirm();
    await screen.findAllByText(/今回の注文は送っていません/);
    failure = new Error("取り直せません");
    candidates = CART_COUPONS.slice(1);
    rerender(tree());

    expect(screen.getByText("結果を確認できませんでした")).toBeVisible();
    expect(screen.getByText(/問題が発生しました/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "注文を確定する" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    expect(screen.getByText(/クーポンは選び直せません/)).toBeVisible();

    const [none] = screen.getAllByRole("radio");
    if (none === undefined) throw new Error("クーポンの選択肢が無い");
    await userEvent.click(none);
    await confirm();

    expect(refresh).toHaveBeenCalledOnce();
    expect(placeOrderAnswer).toHaveBeenCalledTimes(3);
    expect(sent(0)).toEqual([
      [expect.stringMatching(UUID)],
      [CART_COUPONS[0]?.id],
      [encodeShownLines(ORDERABLE_CART.lines)],
    ]);
    expect(sent(2)).toEqual(sent(0));
  });

  it("取り直しを待つあいだは再試行を押せなくし、届いたら中身に戻す", async () => {
    const answer = Promise.withResolvers<void>();
    failure = new Error("取り直せません");
    refresh.mockImplementation(() => {
      failure = undefined;
      refetching = answer.promise;
    });
    render(tree());

    await act(async () => screen.getByRole("button", { name: "再試行" }).click());

    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => answer.resolve());

    expect(await screen.findByText("お届け先")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("待った取り直しがまた失敗したら、もう一度押して中身に戻せる", async () => {
    const answer = Promise.withResolvers<void>();
    failure = new Error("取り直せません");
    refresh.mockImplementationOnce(() => {
      refetching = answer.promise;
    });
    render(tree());

    await act(async () => screen.getByRole("button", { name: "再試行" }).click());

    expect(screen.getByRole("button", { name: "再試行中…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await act(async () => answer.resolve());
    await userEvent.click(await screen.findByRole("button", { name: "再試行" }));

    expect(refresh).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("お届け先")).toBeVisible();
  });

  it("a11y 自動検査に違反しない", async () => {
    failure = new Error("取り直せません");
    const { container } = render(tree());

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });
});
