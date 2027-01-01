// @vitest-environment jsdom

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { axe } from "vitest-axe";
import { overlayHistoryStore } from "@/components/design-system/overlay/overlay-history-store";
import { createRefusalRegion, REFUSED_FOR_VIEWER } from "@/components/personal-content.fixture";
import { ErrorKind } from "@/errors/error-kind";
import { failedActionState, idleActionState, succeededActionState } from "@/model/action-state";
import { COUPON_DISCOUNT_RATE_INVALID_MESSAGE } from "../../coupon-discount";
import { ADMIN_PRODUCT_LIST_PATH, adminProductDiscontinuePath } from "../../paths";
import { COUPON_VALIDITY_DAYS_INVALID_MESSAGE } from "./coupon-rules";
import {
  BLOCKED_IMPACT,
  DISCONTINUE_PRODUCT,
  DISCONTINUE_RESULT,
  DISCONTINUED_AT,
  OPEN_IMPACT,
} from "./discontinue.fixture";
import {
  DISCONTINUE_CONFLICT_MESSAGE,
  DISCONTINUE_RESEND_CONFLICT_MESSAGE,
  type DiscontinueProductAction,
  type DiscontinueProductState,
} from "./form-state";
import { AdminProductDiscontinueView, type AdminProductDiscontinueViewProps } from "./view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REMAINING_MARKER = "残っている購入の区画";
const LOCKED_MESSAGE =
  "前回の廃番の結果が分かるまで、条件は書き換えられません。同じ条件でもう一度廃番にしてください。";

const idle: DiscontinueProductAction = () => Promise.resolve(idleActionState());

/** 送られたら決まった結果を返す送信先。 */
function returning(state: DiscontinueProductState) {
  return vi.fn<DiscontinueProductAction>(() => Promise.resolve(state));
}

/** 答えを {@link answer} まで保留する送信先。 */
function holding() {
  const waiting = Promise.withResolvers<DiscontinueProductState>();
  onTestFinished(() => waiting.resolve(idleActionState()));

  return {
    action: vi.fn<DiscontinueProductAction>(() => waiting.promise),
    answer: (state: DiscontinueProductState) => act(async () => waiting.resolve(state)),
  };
}

const UNAVAILABLE: DiscontinueProductState = failedActionState({
  formError: "混み合っています。",
  kind: ErrorKind.UNAVAILABLE,
});
const CONFLICTED: DiscontinueProductState = failedActionState({
  formError: DISCONTINUE_CONFLICT_MESSAGE,
  kind: ErrorKind.CONFLICT,
});

function props(
  overrides: Partial<AdminProductDiscontinueViewProps> = {},
): AdminProductDiscontinueViewProps {
  return {
    product: DISCONTINUE_PRODUCT,
    standing: { kind: "open", impact: OPEN_IMPACT },
    remainingPurchases: <p>{REMAINING_MARKER}</p>,
    discontinueAction: idle,
    ...overrides,
  };
}

function renderView(overrides: Partial<AdminProductDiscontinueViewProps> = {}) {
  return render(<AdminProductDiscontinueView {...props(overrides)} />);
}

function rateField(): HTMLElement {
  return screen.getByRole("textbox", { name: "値引き率（%）" });
}

function daysField(): HTMLElement {
  return screen.getByRole("textbox", { name: "有効日数" });
}

/** 条件を打って確認を開く。 */
async function openConfirmation(rate = "10", days = "30"): Promise<HTMLElement> {
  await userEvent.type(rateField(), rate);
  await userEvent.type(daysField(), days);
  await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));

  return screen.findByRole("alertdialog");
}

/** 確認を通って送る。 */
async function submit(rate?: string, days?: string): Promise<HTMLElement> {
  const dialog = await openConfirmation(rate, days);

  await userEvent.click(within(dialog).getByRole("button", { name: "廃番にする" }));

  return dialog;
}

describe("AdminProductDiscontinueView", () => {
  it("ログインの理由で断られたら、いまの人を 1 度だけ確かめさせる", async () => {
    const { wrapper, countRefusals } = createRefusalRegion();
    render(
      <AdminProductDiscontinueView
        {...props({ discontinueAction: returning(REFUSED_FOR_VIEWER) })}
      />,
      { wrapper },
    );

    await submit();

    await waitFor(() => expect(countRefusals()).toBe(1));
  });

  // ----- 実行できるとき -----
  it("見積もりと、空の条件の欄と、実行の入口を出す", () => {
    renderView();

    expect(screen.getByRole("heading", { name: "影響の見積もり" })).toBeInTheDocument();
    expect(rateField()).toHaveValue("");
    expect(daysField()).toHaveValue("");
    expect(screen.getByRole("button", { name: "廃番にする" })).toBeInTheDocument();
  });

  it("進行中の購入が無ければ、残っている購入の区画を出さない", () => {
    renderView();

    expect(screen.queryByText(REMAINING_MARKER)).not.toBeInTheDocument();
  });

  it("見積もりの取り直しを、この画面自身へ向ける", () => {
    renderView();

    expect(screen.getByRole("link", { name: "読み込み直す" })).toHaveAttribute(
      "href",
      adminProductDiscontinuePath(DISCONTINUE_PRODUCT.id),
    );
  });

  it("やめる導線を一覧へ向ける", () => {
    renderView();

    expect(screen.getByRole("link", { name: "キャンセル" })).toHaveAttribute(
      "href",
      ADMIN_PRODUCT_LIST_PATH,
    );
  });

  it("条件を打たずに実行の入口を押しても確認を開かず、両方の欄に誤りを出す", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(rateField()).toHaveAccessibleDescription(
      expect.stringContaining(COUPON_DISCOUNT_RATE_INVALID_MESSAGE),
    );
    expect(daysField()).toHaveAccessibleDescription(
      expect.stringContaining(COUPON_VALIDITY_DAYS_INVALID_MESSAGE),
    );
  });

  it("読めない欄があるうちは確認を開かず、その欄だけに誤りを出す", async () => {
    renderView();

    await userEvent.type(rateField(), "10%");
    await userEvent.type(daysField(), "30");
    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(rateField()).toHaveAccessibleDescription(
      expect.stringContaining(COUPON_DISCOUNT_RATE_INVALID_MESSAGE),
    );
    expect(daysField()).not.toHaveAccessibleDescription(
      expect.stringContaining(COUPON_VALIDITY_DAYS_INVALID_MESSAGE),
    );
  });

  it("条件を打ち直すと、確認を開く前に出した誤りを下げる", async () => {
    renderView();

    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));
    await userEvent.type(rateField(), "1");

    expect(rateField()).not.toHaveAccessibleDescription(
      expect.stringContaining(COUPON_DISCOUNT_RATE_INVALID_MESSAGE),
    );
  });

  it("条件が読めれば、商品の名前を見出しにした確認を開く", async () => {
    renderView();

    expect(await openConfirmation()).toHaveAccessibleName(
      `${DISCONTINUE_PRODUCT.name} を廃番にしますか？`,
    );
  });

  it("確認をやめても、打った条件を残す", async () => {
    renderView();

    const dialog = await openConfirmation("12.5", "30");

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(rateField()).toHaveValue("12.5");
    expect(daysField()).toHaveValue("30");
  });

  it("確認を通った送信に、対象・冪等キー・打った条件・確認の合図を載せる", async () => {
    const action = returning(idleActionState());

    renderView({ discontinueAction: action });
    await submit("12.5", "30");

    const sent = action.mock.calls[0]?.[1];

    expect(sent?.get("productId")).toBe(DISCONTINUE_PRODUCT.id);
    expect(sent?.get("idempotencyKey")).toMatch(UUID);
    expect(sent?.get("couponDiscountRate")).toBe("12.5");
    expect(sent?.get("couponValidityDays")).toBe("30");
    expect(sent?.get("confirmed")).toBe("true");
  });

  it("取り直しで描き直しても、mount のときの鍵で送る", async () => {
    const action = returning(idleActionState());
    const { rerender } = renderView({ discontinueAction: action });
    const opened = await openConfirmation();
    const first = opened.querySelector<HTMLInputElement>('[name="idempotencyKey"]')?.value;

    await userEvent.click(within(opened).getByRole("button", { name: "やめる" }));
    rerender(<AdminProductDiscontinueView {...props({ discontinueAction: action })} />);
    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "廃番にする" }),
    );

    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(first).toMatch(UUID);
    expect(action.mock.calls[0]?.[1].get("idempotencyKey")).toBe(first);
  });

  it("成立したら確認を閉じ、見積もりではなく実行の応答の件数を確認の外に出す", async () => {
    renderView({ discontinueAction: returning(succeededActionState(DISCONTINUE_RESULT)) });

    await submit();

    const result = await screen.findByRole("alert");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(result).toHaveTextContent("廃番にしました");
    expect(result).toHaveTextContent(`${DISCONTINUE_RESULT.affectedCartCount} 件`);
    expect(result).not.toHaveTextContent(`${OPEN_IMPACT.affectedCartCount} 件`);
  });

  it("成立した後に廃番済みの姿へ取り直されても、結果を残す", async () => {
    const action = returning(succeededActionState(DISCONTINUE_RESULT));
    const { rerender } = renderView({ discontinueAction: action });

    await submit();
    await screen.findByText("廃番にしました");

    rerender(
      <AdminProductDiscontinueView
        {...props({
          discontinueAction: action,
          standing: { kind: "discontinued", discontinuedAt: DISCONTINUED_AT },
        })}
      />,
    );

    expect(screen.getByText("廃番にしました")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "廃番済み" })).toBeInTheDocument();
  });

  it("進行中の購入が残って拒まれたら確認を閉じ、理由を確認の外に出す", async () => {
    renderView({
      discontinueAction: returning(
        failedActionState({ formError: DISCONTINUE_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
      ),
    });

    await submit();

    const feedback = await screen.findByRole("alert");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(feedback).toHaveTextContent("廃番にできませんでした");
    expect(feedback).toHaveTextContent(DISCONTINUE_CONFLICT_MESSAGE);
  });

  it("拒まれた後に進行中の購入がある姿へ取り直されても、理由を残して購入を並べる", async () => {
    const action = returning(
      failedActionState({ formError: DISCONTINUE_CONFLICT_MESSAGE, kind: ErrorKind.CONFLICT }),
    );
    const { rerender } = renderView({ discontinueAction: action });

    await submit();
    await screen.findByText(DISCONTINUE_CONFLICT_MESSAGE);

    rerender(
      <AdminProductDiscontinueView
        {...props({
          discontinueAction: action,
          standing: { kind: "open", impact: BLOCKED_IMPACT },
        })}
      />,
    );

    expect(screen.getByText(DISCONTINUE_CONFLICT_MESSAGE)).toBeInTheDocument();
    expect(screen.getByText(REMAINING_MARKER)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "廃番にする" })).not.toBeInTheDocument();
  });

  it("全体の文言の無い拒否では、確認の外に報せを出さない", async () => {
    renderView({
      discontinueAction: returning(
        failedActionState({ formError: null, kind: ErrorKind.CONFLICT }),
      ),
    });

    await submit();

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByText("廃番にできませんでした")).not.toBeInTheDocument();
  });

  it("条件を接続先に拒まれたら確認を開いたまま中に文言を出し、その欄のそばにも出す", async () => {
    const message = "値引き率は受け付けられませんでした。入力し直してください。";

    renderView({
      discontinueAction: returning(
        failedActionState({
          formError: null,
          fieldErrors: { couponDiscountRate: [message] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    });

    const dialog = await submit();

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBe(dialog);

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(rateField()).toHaveAccessibleDescription(expect.stringContaining(message));
  });

  it("接続先に拒まれた後に条件を打ち直すと、その欄に残っていた拒否の文言を下げる", async () => {
    const message = "値引き率は受け付けられませんでした。入力し直してください。";

    renderView({
      discontinueAction: returning(
        failedActionState({
          formError: null,
          fieldErrors: { couponDiscountRate: [message] },
          kind: ErrorKind.VALIDATION,
        }),
      ),
    });

    const dialog = await submit();

    await within(dialog).findByText(message);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.type(rateField(), "1");

    expect(rateField()).not.toHaveAccessibleDescription(expect.stringContaining(message));
  });

  it("一時的に受け付けられなかったら、確認を開いたまま中に文言を出す", async () => {
    renderView({
      discontinueAction: returning(
        failedActionState({ formError: "混み合っています。", kind: ErrorKind.UNAVAILABLE }),
      ),
    });

    const dialog = await submit();

    expect(await within(dialog).findByText("混み合っています。")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBe(dialog);
  });

  it("確認を開き直すと、直前の失敗を下げる", async () => {
    renderView({
      discontinueAction: returning(
        failedActionState({ formError: "混み合っています。", kind: ErrorKind.UNAVAILABLE }),
      ),
    });

    const dialog = await submit();

    await within(dialog).findByText("混み合っています。");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));

    const reopened = await screen.findByRole("alertdialog");

    expect(within(reopened).queryByText("混み合っています。")).not.toBeInTheDocument();
  });

  it("結果が定まらない失敗のあとは、条件を書き換えさせず、同じ鍵で送り直させる", async () => {
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action.mockResolvedValueOnce(
      failedActionState({ formError: "混み合っています。", kind: ErrorKind.UNAVAILABLE }),
    );
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");

    await within(dialog).findByText("混み合っています。");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    expect(screen.getByRole("group", { name: "代替クーポンの条件" })).toHaveAccessibleDescription(
      LOCKED_MESSAGE,
    );

    await userEvent.type(rateField(), "5");

    expect(rateField()).toHaveValue("10");

    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "廃番にする" }),
    );

    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action.mock.calls[0]?.[1].get("idempotencyKey")).toMatch(UUID);
    expect(action.mock.calls[1]?.[1].get("idempotencyKey")).toBe(
      action.mock.calls[0]?.[1].get("idempotencyKey"),
    );
    expect(action.mock.calls[1]?.[1].get("couponDiscountRate")).toBe("10");
  });

  it("結果が定まらない失敗の送り直しが権限の不足で断られても、条件を止めたまま、同じ鍵で送り直させる", async () => {
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action
      .mockResolvedValueOnce(
        failedActionState({ formError: "混み合っています。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(
        failedActionState({ formError: "権限がありません。", kind: ErrorKind.PERMISSION_DENIED }),
      );
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");
    const press = () => userEvent.click(within(dialog).getByRole("button", { name: "廃番にする" }));

    await within(dialog).findByText("混み合っています。");
    await press();
    await within(dialog).findByText("権限がありません。");
    await press();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    const keys = action.mock.calls.map(([, sent]) => sent.get("idempotencyKey"));

    expect(keys[0]).toMatch(UUID);
    expect(new Set(keys).size).toBe(1);
  });

  it("送る前に止まった送信のあとは、打ち直した条件を同じ鍵で送る", async () => {
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action.mockResolvedValueOnce(failedActionState({ formError: "送れませんでした。" }));
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");

    await within(dialog).findByText("送れませんでした。");
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.clear(rateField());
    await userEvent.clear(daysField());
    await submit("20", "30");
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));

    const [first, second] = action.mock.calls.map(([, sent]) => sent);

    expect(first?.get("idempotencyKey")).toMatch(UUID);
    expect(second?.get("idempotencyKey")).toBe(first?.get("idempotencyKey"));
    expect(second?.get("couponDiscountRate")).toBe("20");
  });

  it("結果が定まらない失敗の送り直しが送る前に止まっても、条件を止めたまま、同じ鍵と条件で送り直させる", async () => {
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action
      .mockResolvedValueOnce(
        failedActionState({ formError: "混み合っています。", kind: ErrorKind.UNAVAILABLE }),
      )
      .mockResolvedValueOnce(failedActionState({ formError: "送れませんでした。" }));
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");
    const press = () => userEvent.click(within(dialog).getByRole("button", { name: "廃番にする" }));

    await within(dialog).findByText("混み合っています。");
    await press();
    await within(dialog).findByText("送れませんでした。");
    await press();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    const [first, , third] = action.mock.calls.map(([, sent]) => [...sent.entries()]);

    expect(third).toEqual(first);
    expect(first).toContainEqual(["couponDiscountRate", "10"]);
  });

  it("送っているあいだは確認を閉じさせず、条件も変えさせず、止めた理由は出さない", async () => {
    const { action } = holding();
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");

    expect(
      await within(dialog).findByRole("button", { name: "廃番にしています…" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).getByRole("button", { name: "やめる" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");

    expect(screen.getByRole("alertdialog")).toBe(dialog);
    expect(screen.getByRole("textbox", { name: "値引き率（%）", hidden: true })).toHaveAttribute(
      "readonly",
    );
    expect(screen.queryByText(LOCKED_MESSAGE)).not.toBeInTheDocument();
  });

  it("画面を離れた後に失敗が届いたら確認を開き直し、やめると廃番の入口へ戻す", async () => {
    const { action, answer } = holding();
    renderView({ discontinueAction: action });

    await submit();
    act(() => overlayHistoryStore.dismissAll());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await answer(UNAVAILABLE);

    const dialog = await screen.findByRole("alertdialog");
    const alert = within(dialog).getByRole("alert");

    expect(alert).toHaveTextContent("結果を確認できませんでした");
    await waitFor(() => expect(alert.parentElement).toHaveFocus());

    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "廃番にする" })).toHaveFocus());
  });

  it("結果が定まらない失敗の送り直しが 409 なら、確認を閉じてどちらとも読める文言を画面に出し、同じ鍵で送り直させる", async () => {
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action.mockResolvedValueOnce(UNAVAILABLE).mockResolvedValueOnce(CONFLICTED);
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");

    await within(dialog).findByText("混み合っています。");
    await userEvent.click(within(dialog).getByRole("button", { name: "廃番にする" }));

    const feedback = await screen.findByText(DISCONTINUE_RESEND_CONFLICT_MESSAGE);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(feedback.closest("[role='alert']")).toHaveTextContent("結果を確認できませんでした");
    expect(screen.queryByText(DISCONTINUE_CONFLICT_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "代替クーポンの条件" })).toHaveAccessibleDescription(
      LOCKED_MESSAGE,
    );

    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "廃番にする" }),
    );
    await waitFor(() => expect(action).toHaveBeenCalledTimes(3));

    const [first, , third] = action.mock.calls.map(([, sent]) => [...sent.entries()]);

    expect(third).toEqual(first);
  });

  it("結果が定まらないまま立ち位置が替わって戻っても、条件を止めたままにする", async () => {
    const action = returning(UNAVAILABLE);
    const { rerender } = renderView({ discontinueAction: action });
    const show = (impact: typeof OPEN_IMPACT) =>
      rerender(
        <AdminProductDiscontinueView
          {...props({ discontinueAction: action, standing: { kind: "open", impact } })}
        />,
      );

    const dialog = await submit("10", "30");

    await within(dialog).findByText("混み合っています。");
    show(BLOCKED_IMPACT);
    show(OPEN_IMPACT);

    expect(screen.getByRole("textbox", { name: "値引き率（%）", hidden: true })).toHaveValue("10");
    expect(screen.getByRole("textbox", { name: "値引き率（%）", hidden: true })).toHaveAttribute(
      "readonly",
    );
  });

  it("送っているあいだに購入が残る姿へ替わったら失敗を画面に出し、実行できる姿へ戻ると確認の中にだけ出す", async () => {
    const { action, answer } = holding();
    const { rerender } = renderView({ discontinueAction: action });
    const show = (impact: typeof OPEN_IMPACT) =>
      rerender(
        <AdminProductDiscontinueView
          {...props({ discontinueAction: action, standing: { kind: "open", impact } })}
        />,
      );

    await submit();
    show(BLOCKED_IMPACT);
    await answer(UNAVAILABLE);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("混み合っています。");

    show(OPEN_IMPACT);

    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByText("混み合っています。")).toBeInTheDocument();
    expect(screen.getAllByText("混み合っています。")).toHaveLength(1);
  });

  it("条件を拒まれたあとは、打ち直した条件を別の鍵で送る", async () => {
    const message = "値引き率は受け付けられませんでした。入力し直してください。";
    const action = vi.fn<DiscontinueProductAction>(() => Promise.resolve(idleActionState()));

    action.mockResolvedValueOnce(
      failedActionState({
        formError: null,
        fieldErrors: { couponDiscountRate: [message] },
        kind: ErrorKind.VALIDATION,
      }),
    );
    renderView({ discontinueAction: action });

    const dialog = await submit("10", "30");

    await within(dialog).findByText(message);
    await userEvent.click(within(dialog).getByRole("button", { name: "やめる" }));
    await userEvent.clear(rateField());
    await userEvent.type(rateField(), "20");
    await userEvent.click(screen.getByRole("button", { name: "廃番にする" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "廃番にする" }),
    );

    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(action.mock.calls[1]?.[1].get("idempotencyKey")).toMatch(UUID);
    expect(action.mock.calls[1]?.[1].get("idempotencyKey")).not.toBe(
      action.mock.calls[0]?.[1].get("idempotencyKey"),
    );
    expect(action.mock.calls[1]?.[1].get("couponDiscountRate")).toBe("20");
  });

  it("結果が無いうちは、結果も失敗の報せも出さない", () => {
    renderView();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("実行できるときの a11y 検査を通る", async () => {
    const { container } = renderView();

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  it("結果を出した状態で a11y 検査を通る", async () => {
    const { container } = renderView({
      discontinueAction: returning(succeededActionState(DISCONTINUE_RESULT)),
    });

    await submit();
    await screen.findByText("廃番にしました");

    expect(
      (await axe(container, { rules: { "color-contrast": { enabled: false } } })).violations,
    ).toEqual([]);
  });

  // ----- 進行中の購入が残っているとき -----
  it("実行の入口と条件の欄を出さず、残っている購入の区画を出す", () => {
    renderView({ standing: { kind: "open", impact: BLOCKED_IMPACT } });

    expect(screen.getByText(REMAINING_MARKER)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "廃番にする" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "値引き率（%）" })).not.toBeInTheDocument();
  });

  // ----- 既に廃番のとき -----
  it("廃番済みであることと一覧へ戻る導線だけを出し、見積もりも実行の入口も出さない", () => {
    renderView({ standing: { kind: "discontinued", discontinuedAt: DISCONTINUED_AT } });

    expect(screen.getByRole("heading", { name: "廃番済み" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "商品一覧へ戻る" })).toHaveAttribute(
      "href",
      ADMIN_PRODUCT_LIST_PATH,
    );
    expect(screen.queryByRole("heading", { name: "影響の見積もり" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "廃番にする" })).not.toBeInTheDocument();
    expect(screen.queryByText(REMAINING_MARKER)).not.toBeInTheDocument();
  });
});
