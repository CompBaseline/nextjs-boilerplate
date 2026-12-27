import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { withErrorDetails } from "@/errors/error-meta";
import { failedActionState, idleActionState } from "@/model/action-state";

const { createPurchase, getSignedInCart, redirect, removeMyCartItem, revalidatePath, warn } =
  vi.hoisted(() => ({
    createPurchase: vi.fn(),
    getSignedInCart: vi.fn(),
    redirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    removeMyCartItem: vi.fn(),
    revalidatePath: vi.fn(),
    warn: vi.fn(),
  }));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect,
}));
vi.mock("@/adapters/server/api/cart", () => ({ getSignedInCart, removeMyCartItem }));
vi.mock("@/adapters/server/api/purchases", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/adapters/server/api/purchases")>()),
  createPurchase,
}));
vi.mock("@/logging/logging.server", () => ({
  getLogger: () => ({ warn }),
  reportQuietly: (task: () => void) => task(),
}));

import { PURCHASE_COUPON_FIELD } from "@/adapters/server/api/purchases";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { toProductId } from "@/model/product/product";
import { placeOrderAction } from "./actions";
import {
  BLOCKED_CART,
  CART_COUPONS,
  EARPHONE_LINE,
  EMPTY_CART,
  ORDERABLE_CART,
  PARTIALLY_ORDERABLE_CART,
  WATCH_LINE,
} from "./checkout.fixture";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "./form-fields";
import type { PlaceOrderFormState } from "./form-state";
import { encodeShownLines } from "./shown-lines";

const KEY = "0195f0c2-0000-7000-a000-000000000001";
const PURCHASE_ID = "0195f0c2-0000-7000-9000-000000000001";
const IDLE: PlaceOrderFormState = idleActionState();
const ADDED_LINE = {
  ...EARPHONE_LINE,
  productId: toProductId("0195f0c2-0000-7000-8000-000000000009"),
};
const COUPON_ID = CART_COUPONS[0]?.id ?? "";

function formDataOf(overrides: Readonly<Record<string, string>> = {}): FormData {
  const formData = new FormData();

  formData.set(IDEMPOTENCY_KEY_FIELD, KEY);
  formData.set(SHOWN_LINES_FIELD, encodeShownLines(ORDERABLE_CART.lines));

  for (const [key, value] of Object.entries(overrides)) {
    formData.set(key, value);
  }

  return formData;
}

/** 接続先が項目を名指しして拒んだ失敗。 */
function rejectedFields(kind: ErrorKind, details: readonly string[]): Error {
  return createAppError(kind, {
    cause: withErrorDetails(new Error("接続先が拒みました"), details),
  });
}

/** 送信の結果。redirect は例外で表れるため、その行き先も取り出す。 */
async function run(formData: FormData): Promise<{ state?: PlaceOrderFormState; to?: string }> {
  try {
    return { state: await placeOrderAction(IDLE, formData) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (message.startsWith("NEXT_REDIRECT:")) {
      return { to: message.replace("NEXT_REDIRECT:", "") };
    }

    throw error;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  getSignedInCart.mockResolvedValue(ORDERABLE_CART);
  createPurchase.mockResolvedValue(PURCHASE_ID);
});

describe("placeOrderAction", () => {
  // ----- 正常系 -----
  it("送る明細を、画面が送った並びではなく、1 回だけ読んだ送信の時点のカートから組み直す", async () => {
    getSignedInCart.mockResolvedValue({ ...ORDERABLE_CART, lines: [WATCH_LINE, EARPHONE_LINE] });

    await run(formDataOf());

    expect(getSignedInCart).toHaveBeenCalledOnce();
    expect(createPurchase).toHaveBeenCalledExactlyOnceWith(
      [
        { productId: WATCH_LINE.productId, quantity: WATCH_LINE.quantity },
        { productId: EARPHONE_LINE.productId, quantity: EARPHONE_LINE.quantity },
      ],
      KEY,
      null,
    );
  });

  it("成立したら完了画面へ送る", async () => {
    expect((await run(formDataOf())).to).toBe(`/checkout/complete?purchase=${PURCHASE_ID}`);
  });

  it("送るのは積み増しではなく置き換えにする", async () => {
    await run(formDataOf());

    expect(redirect).toHaveBeenLastCalledWith(expect.any(String), "replace");
  });

  it("買った明細だけをカートから取り除き、買えなかった明細は残す", async () => {
    getSignedInCart.mockResolvedValue(PARTIALLY_ORDERABLE_CART);

    await run(
      formDataOf({ [SHOWN_LINES_FIELD]: encodeShownLines(PARTIALLY_ORDERABLE_CART.lines) }),
    );

    expect(removeMyCartItem.mock.calls.map(([productId]) => productId)).toEqual([
      "0195f0c2-0000-7000-8000-000000000001",
      "0195f0c2-0000-7000-8000-000000000005",
    ]);
  });

  it("外枠のカートも取り直させる", async () => {
    await run(formDataOf());

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("値の変わった明細も、その金額を画面で見せていれば購入に載せる", async () => {
    getSignedInCart.mockResolvedValue(PARTIALLY_ORDERABLE_CART);

    await run(
      formDataOf({ [SHOWN_LINES_FIELD]: encodeShownLines(PARTIALLY_ORDERABLE_CART.lines) }),
    );

    expect(createPurchase).toHaveBeenCalledExactlyOnceWith(
      [
        { productId: "0195f0c2-0000-7000-8000-000000000001", quantity: 3 },
        { productId: "0195f0c2-0000-7000-8000-000000000005", quantity: 1 },
      ],
      KEY,
      null,
    );
  });

  it("クーポンが載っていなければ、使わない購入として送る", async () => {
    await run(formDataOf());

    expect(createPurchase).toHaveBeenCalledWith(expect.anything(), KEY, null);
  });

  it("選んだクーポンが載っていれば、そのクーポンを購入へ渡す", async () => {
    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(createPurchase).toHaveBeenCalledWith(expect.anything(), KEY, COUPON_ID);
  });

  // ----- 異常系 -----
  it("鍵が無い送信は受け付けない", async () => {
    const formData = formDataOf();
    formData.delete(IDEMPOTENCY_KEY_FIELD);

    const { state } = await run(formData);

    expect(state).toMatchObject({
      formError: expect.stringContaining("開き直して"),
      status: "error",
    });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("クーポンが識別子として読めない送信は受け付けず、カートも読まない", async () => {
    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: "not-a-uuid" }));

    expect(state).toMatchObject({
      formError: expect.stringContaining("開き直して"),
      status: "error",
    });
    expect(getSignedInCart).not.toHaveBeenCalled();
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("クーポンの項目が空の文字列なら、載っていない扱いにせず受け付けない", async () => {
    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: "" }));

    expect(state).toMatchObject({
      formError: expect.stringContaining("開き直して"),
      status: "error",
    });
    expect(getSignedInCart).not.toHaveBeenCalled();
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("画面で見せた明細が載っていない送信は受け付けず、カートも読まない", async () => {
    const formData = formDataOf();
    formData.delete(SHOWN_LINES_FIELD);

    expect((await run(formData)).state).toStrictEqual(
      failedActionState({ formError: "画面を開き直してから、もう一度お試しください。" }),
    );
    expect(getSignedInCart).not.toHaveBeenCalled();
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: "単価が変わっていれば",
      lines: [{ ...EARPHONE_LINE, unitPrice: "99.99" }, WATCH_LINE],
    },
    { label: "数量が変わっていれば", lines: [{ ...EARPHONE_LINE, quantity: 1 }, WATCH_LINE] },
    {
      label: "一部だけ買えなくなっていれば",
      lines: [{ ...EARPHONE_LINE, issues: ["outOfStock"] }, WATCH_LINE],
    },
    { label: "商品が加わっていれば", lines: [EARPHONE_LINE, WATCH_LINE, ADDED_LINE] },
    { label: "商品が消えていれば", lines: [WATCH_LINE] },
    {
      label: "どれも買えなくなっていれば",
      lines: ORDERABLE_CART.lines.map((line) => ({ ...line, issues: ["outOfStock"] })),
    },
    { label: "カートが空になっていれば", lines: [] },
  ])("見せた内容から$label送らず、分類を付けずに止まったことを返す", async ({ lines }) => {
    getSignedInCart.mockResolvedValue({ ...ORDERABLE_CART, lines });

    expect((await run(formDataOf())).state).toStrictEqual({
      status: "error",
      formError: "注文はまだ確定していません。新しい内容を確かめてから、もう一度確定してください。",
      contentChanged: true,
    });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/checkout");
    expect(createPurchase).not.toHaveBeenCalled();
    expect(removeMyCartItem).not.toHaveBeenCalled();
  });

  it("買える明細が 1 つも無ければ送らない", async () => {
    getSignedInCart.mockResolvedValue(BLOCKED_CART);

    const { state } = await run(
      formDataOf({ [SHOWN_LINES_FIELD]: encodeShownLines(BLOCKED_CART.lines) }),
    );

    expect(state).toStrictEqual(
      failedActionState({ formError: expect.stringContaining("購入できる商品がありません") }),
    );
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("空のカートを見せていた送信も、購入できる商品が無いとして送らない", async () => {
    getSignedInCart.mockResolvedValue(EMPTY_CART);

    expect((await run(formDataOf({ [SHOWN_LINES_FIELD]: "[]" }))).state).toStrictEqual(
      failedActionState({ formError: expect.stringContaining("購入できる商品がありません") }),
    );
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("在庫や価格が確定の瞬間に変わったときは、確かめ直させる", async () => {
    createPurchase.mockRejectedValue(createAppError(ErrorKind.CONFLICT));

    const { state } = await run(formDataOf());

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("在庫か価格"),
      kind: ErrorKind.CONFLICT,
    });
  });

  it("在庫や価格の衝突は、クーポンを名指ししていてもクーポンの拒否として扱わない", async () => {
    createPurchase.mockRejectedValue(rejectedFields(ErrorKind.CONFLICT, [PURCHASE_COUPON_FIELD]));

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("在庫か価格"),
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
  });

  it("クーポンを名指しして拒まれたら、候補を取り直させる", async () => {
    createPurchase.mockRejectedValue(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]));

    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(revalidatePath).toHaveBeenCalledWith("/checkout");
  });

  it("クーポンを名指しして拒まれたら、クーポンの欄とフォームの両方へ理由を返す", async () => {
    createPurchase.mockRejectedValue(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]));

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("クーポン"),
      fieldErrors: { couponId: ["このクーポンは使えなくなりました。選び直してください。"] },
      kind: ErrorKind.VALIDATION,
    });
  });

  it("クーポンを名指しして拒まれたら、完了へ送らずカートも触らない", async () => {
    createPurchase.mockRejectedValue(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]));

    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(redirect).not.toHaveBeenCalled();
    expect(removeMyCartItem).not.toHaveBeenCalled();
  });

  it("名指しの無い入力の拒否は、分類ごとの文言で返し候補を取り直させない", async () => {
    createPurchase.mockRejectedValue(createAppError(ErrorKind.VALIDATION));

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.VALIDATION).message,
      status: "error",
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
    expect(revalidatePath).not.toHaveBeenCalledWith("/checkout");
  });

  it("クーポン以外の項目を名指しした拒否は、分類ごとの文言で返し候補を取り直させない", async () => {
    createPurchase.mockRejectedValue(rejectedFields(ErrorKind.VALIDATION, ["other"]));

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.VALIDATION).message,
      status: "error",
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
    expect(revalidatePath).not.toHaveBeenCalledWith("/checkout");
  });

  it("それ以外の失敗は、分類とその文言を付けて返す", async () => {
    createPurchase.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    expect((await run(formDataOf())).state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
      kind: ErrorKind.UNAVAILABLE,
      status: "error",
    });
  });

  it("確定で認証が切れていたら、確認画面へ戻る入り直しへ送る", async () => {
    createPurchase.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect(await run(formDataOf())).toEqual({ to: "/login?returnUrl=%2Fcheckout" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("カートを読む時点で認証が切れていたら、確認画面へ戻る入り直しへ送る", async () => {
    getSignedInCart.mockRejectedValue(createAppError(ErrorKind.UNAUTHENTICATED));

    expect(await run(formDataOf())).toEqual({ to: "/login?returnUrl=%2Fcheckout" });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("カートを読めなければ、購入を送らず、分類を付けずに理由だけを返す", async () => {
    getSignedInCart.mockRejectedValue(
      createAppError(ErrorKind.UNAVAILABLE, { cause: new Error("応答がありません") }),
    );

    expect((await run(formDataOf())).state).toStrictEqual(
      failedActionState({ formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message }),
    );
    expect(createPurchase).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      cause: "Error: 応答がありません",
    });
  });

  it("分類の無いエラーでカートを読めなければ、内部エラーの文言を分類を付けずに返す", async () => {
    getSignedInCart.mockRejectedValue(new Error("分類なし"));

    expect((await run(formDataOf())).state).toStrictEqual(
      failedActionState({ formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message }),
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), { cause: "Error: 分類なし" });
  });

  it("後始末が通らなくても完了へ送る", async () => {
    removeMyCartItem.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    expect((await run(formDataOf())).to).toBe(`/checkout/complete?purchase=${PURCHASE_ID}`);
    expect(warn).toHaveBeenCalled();
  });
});
