import { beforeEach, describe, expect, it, vi } from "vitest";

import { createAppError } from "@/errors/app-error";
import { getDefaultErrorMeta } from "@/errors/error-catalog";
import { ErrorKind } from "@/errors/error-kind";
import { withErrorDetails } from "@/errors/error-meta";
import { failedActionState } from "@/model/action-state";
import type { SendReply, StoppedReply, SubmissionSource } from "@/model/submission-record";

const {
  createPurchase,
  getSignedInCart,
  identifyPerson,
  redirect,
  refresh,
  removeMyCartItem,
  revalidatePath,
  unstable_rethrow,
  warn,
} = vi.hoisted(() => ({
  createPurchase: vi.fn(),
  getSignedInCart: vi.fn(),
  identifyPerson: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  refresh: vi.fn(),
  removeMyCartItem: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_rethrow: vi.fn((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("NEXT_REDIRECT:")) throw error;
  }),
  warn: vi.fn(),
}));

vi.mock("next/cache", () => ({ refresh, revalidatePath }));
vi.mock("next/navigation", () => ({
  RedirectType: { push: "push", replace: "replace" },
  redirect,
  unstable_rethrow,
}));
vi.mock("@/adapters/server/auth/session", () => ({ identifyPerson }));
vi.mock("@/adapters/server/submission-record/completion-proof", () => ({
  sealProof: () => Promise.resolve("proof"),
}));
vi.mock("@/adapters/server/submission-record/record-cookie", async () => {
  const { recordsInMemory } = await import(
    "@/adapters/server/submission-record/recorded-send.fixture"
  );

  return recordsInMemory();
});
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
import {
  answering,
  forgetRecords,
  recordedReply,
  SCREEN,
  SIGNED_IN,
} from "@/adapters/server/submission-record/recorded-send.fixture";
import { readView } from "@/adapters/server/submission-record/submission-record";
import { ORDER } from "@/app/recorded-submission";
import {
  BLOCKED_CART,
  CART_COUPONS,
  EARPHONE_LINE,
  EMPTY_CART,
  ORDERABLE_CART,
  PARTIALLY_ORDERABLE_CART,
  WATCH_LINE,
} from "@/features/checkout/checkout.fixture";
import { COUPON_ID_FIELD, SHOWN_LINES_FIELD } from "@/features/checkout/form-fields";
import type { PlaceOrderFormState } from "@/features/checkout/form-state";
import { encodeShownLines } from "@/features/checkout/shown-lines";
import { IDEMPOTENCY_KEY_FIELD } from "@/model/idempotency-key";
import { toProductId } from "@/model/product/product";
import { OTHER_PERSON } from "@/model/viewer.fixture";
import { endOrderAction, reserveOrderAction, sendOrderAction } from "./actions";

const KEY = "0195f0c2-0000-7000-a000-000000000001";
const PURCHASE_ID = "0195f0c2-0000-7000-9000-000000000001";
const COMPLETE_URL = `/checkout/complete?purchase=${PURCHASE_ID}&proof=proof`;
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

type Outcome = {
  readonly reply?:
    | StoppedReply
    | SendReply<PlaceOrderFormState>
    | { readonly status: "rejected"; readonly state: PlaceOrderFormState };
  readonly state?: PlaceOrderFormState;
  readonly to?: string;
};

/** 記録してから送る。投げられた例外は、そのまま伝える。 */
function send(source: SubmissionSource, beforeSend?: () => void) {
  return recordedReply({ reserve: reserveOrderAction, send: sendOrderAction }, source, {
    beforeSend,
  });
}

/** 記録してから送った結果。redirect は例外で表れるため、その行き先も取り出す。 */
async function run(source: SubmissionSource, beforeSend?: () => void): Promise<Outcome> {
  try {
    const reply = await send(source, beforeSend);

    return reply.status === "stopped" ? { reply } : { reply, state: reply.state };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";

    if (message.startsWith("NEXT_REDIRECT:")) {
      return { to: message.replace("NEXT_REDIRECT:", "") };
    }

    throw error;
  }
}

/** 応答の届かない購入を 1 つ送り、画面が見せる照合値を返す。 */
async function leaveOpen(
  overrides: Readonly<Record<string, string>> = {},
  kind: ErrorKind = ErrorKind.UNAVAILABLE,
): Promise<string> {
  createPurchase.mockImplementationOnce(answering(createAppError(kind), "sent"));
  const { reply } = await run(formDataOf(overrides));

  if (reply?.status !== "failed" || reply.view?.state !== "sent") {
    throw new Error("結果の分からない購入が残っていません");
  }

  return reply.view.ref;
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetRecords();
  identifyPerson.mockResolvedValue(SIGNED_IN);
  getSignedInCart.mockResolvedValue(ORDERABLE_CART);
  createPurchase.mockImplementation(answering(PURCHASE_ID, "sent", "completed"));
  removeMyCartItem.mockResolvedValue(undefined);
});

describe("reserveOrderAction", () => {
  // ----- 正常系 -----
  it("画面で見せた明細を、送信の時点のカートと 1 回だけ突き合わせてから、記録した送信を指す値を返す", async () => {
    getSignedInCart.mockResolvedValue({ ...ORDERABLE_CART, lines: [WATCH_LINE, EARPHONE_LINE] });

    expect(await reserveOrderAction(SCREEN, formDataOf())).toMatchObject({ status: "reserved" });
    expect(getSignedInCart).toHaveBeenCalledOnce();
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("前の購入の照合値を渡すと、同じ送信を送り直すために記録する", async () => {
    const ref = await leaveOpen();

    expect(await reserveOrderAction(SCREEN, { ref })).toMatchObject({ status: "reserved", ref });
  });

  // ----- 異常系 -----
  it("画面を開いた後に別の人がログインしていたら、カートを読む前に止める", async () => {
    identifyPerson.mockResolvedValue({ kind: "identified", reference: OTHER_PERSON.reference });

    expect(await reserveOrderAction(SCREEN, formDataOf())).toEqual({
      status: "stopped",
      stop: "person-changed",
      view: null,
    });
    expect(getSignedInCart).not.toHaveBeenCalled();
  });

  it("画面の前提を読めなければ、記録せずに止める", async () => {
    const screen = JSON.parse("{}");

    expect(await reserveOrderAction(screen, formDataOf())).toEqual({
      status: "stopped",
      stop: "record-missing",
      view: null,
    });
    expect(getSignedInCart).not.toHaveBeenCalled();
  });

  it("結果の分からない購入を押し直しても、記録が消えていれば送らずに止める", async () => {
    await leaveOpen();
    forgetRecords();
    createPurchase.mockClear();

    expect(
      await recordedReply({ reserve: reserveOrderAction, send: sendOrderAction }, formDataOf(), {
        isResend: true,
      }),
    ).toMatchObject({
      status: "stopped",
      stop: "record-missing",
    });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("前の購入の結果が分からないあいだは、新しい購入を記録しない", async () => {
    const ref = await leaveOpen();

    expect(
      await reserveOrderAction(
        SCREEN,
        formDataOf({ [IDEMPOTENCY_KEY_FIELD]: "0195f0c2-0000-7000-a000-000000000002" }),
      ),
    ).toMatchObject({ status: "stopped", stop: "unsettled", view: { state: "sent", ref } });
  });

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
    expect(refresh).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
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

  it("カートを読む権限が無ければ、分類は付けずに、ログインの理由で断られた印を返す", async () => {
    getSignedInCart.mockRejectedValue(createAppError(ErrorKind.PERMISSION_DENIED));

    expect((await run(formDataOf())).state).toMatchObject({ kind: undefined, viewerRefused: true });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("カートの取得で Next.js の制御の例外を受けたら、失敗にせずそのまま投げる", async () => {
    const control = new Error("NEXT_REDIRECT:/elsewhere");
    getSignedInCart.mockRejectedValue(control);

    await expect(send(formDataOf())).rejects.toBe(control);
    expect(warn).not.toHaveBeenCalled();
  });

  it("分類の無いエラーでカートを読めなければ、内部エラーの文言を分類を付けずに返す", async () => {
    getSignedInCart.mockRejectedValue(new Error("分類なし"));

    expect((await run(formDataOf())).state).toStrictEqual(
      failedActionState({ formError: getDefaultErrorMeta(ErrorKind.INTERNAL).message }),
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), { cause: "Error: 分類なし" });
  });
});

describe("sendOrderAction", () => {
  // ----- 正常系 -----
  it("成立したら完了画面へ送る", async () => {
    expect((await run(formDataOf())).to).toBe(COMPLETE_URL);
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

    const buyer = { kind: "person", reference: SCREEN.person };
    expect(removeMyCartItem.mock.calls).toEqual([
      [buyer, "0195f0c2-0000-7000-8000-000000000001"],
      [buyer, "0195f0c2-0000-7000-8000-000000000005"],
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
        expect.objectContaining({
          productId: "0195f0c2-0000-7000-8000-000000000001",
          quantity: 3,
        }),
        expect.objectContaining({
          productId: "0195f0c2-0000-7000-8000-000000000005",
          quantity: 1,
        }),
      ],
      expect.objectContaining({ idempotencyKey: KEY }),
      null,
    );
  });

  it("クーポンが載っていなければ、使わない購入として送る", async () => {
    await run(formDataOf());

    expect(createPurchase).toHaveBeenCalledWith(expect.anything(), expect.anything(), null);
  });

  it("選んだクーポンが載っていれば、そのクーポンを購入へ渡す", async () => {
    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(createPurchase).toHaveBeenCalledWith(expect.anything(), expect.anything(), COUPON_ID);
  });

  it("前の購入を確かめるときは、いまのカートの明細と記録したクーポンを、同じ冪等キーで送る", async () => {
    const ref = await leaveOpen({ [COUPON_ID_FIELD]: COUPON_ID });
    createPurchase.mockClear();

    expect((await run({ ref })).to).toBe(COMPLETE_URL);
    expect(createPurchase).toHaveBeenCalledExactlyOnceWith(
      ORDERABLE_CART.lines.map(({ productId, quantity }) =>
        expect.objectContaining({ productId, quantity }),
      ),
      expect.objectContaining({ idempotencyKey: KEY }),
      COUPON_ID,
    );
  });

  // ----- 異常系 -----
  it("記録した送信を指す値を読めなければ、送らずに止める", async () => {
    const ticket = JSON.parse("{}");

    expect(await sendOrderAction(ticket)).toMatchObject({ stop: "record-missing" });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("記録した後にカートの明細が変わっていれば、送らずに記録を消し、違いで止まったことを返す", async () => {
    const { reply } = await run(formDataOf(), () =>
      getSignedInCart.mockResolvedValue({ ...ORDERABLE_CART, lines: [WATCH_LINE] }),
    );

    expect(reply).toMatchObject({
      status: "failed",
      state: { status: "error", contentChanged: true },
      view: { state: "none" },
    });
    expect(createPurchase).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("記録した後にカートを読めなければ、送らずに記録を消し、理由を分類を付けずに返す", async () => {
    const { reply } = await run(formDataOf(), () =>
      getSignedInCart.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE)),
    );

    expect(reply).toMatchObject({
      status: "failed",
      state: failedActionState({ formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message }),
      view: { state: "none" },
    });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("前の購入を確かめるとき、カートの明細が変わっていれば、送らずに止めて記録を残す", async () => {
    const ref = await leaveOpen();
    createPurchase.mockClear();
    getSignedInCart.mockResolvedValue({ ...ORDERABLE_CART, lines: [WATCH_LINE] });

    expect((await run({ ref })).reply).toMatchObject({
      stop: "content-changed",
      view: { state: "sent", ref },
    });
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("前の購入を確かめるとき、カートを読めなければ、送らずに記録を残す", async () => {
    const ref = await leaveOpen();
    createPurchase.mockClear();
    getSignedInCart.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    expect((await run({ ref })).reply).toEqual({
      status: "failed",
      state: failedActionState({ formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message }),
      view: expect.objectContaining({ state: "sent", ref }),
    });
    expect(createPurchase).not.toHaveBeenCalled();
    expect(await reserveOrderAction(SCREEN, { ref })).toMatchObject({ status: "reserved" });
  });

  it("結果の分からない購入を押し直したとき、カートを読めなければ、記録を残し、片付けた印を付けない", async () => {
    await leaveOpen();
    createPurchase.mockClear();
    const reply = await recordedReply(
      { reserve: reserveOrderAction, send: sendOrderAction },
      formDataOf(),
      {
        beforeSend: () => getSignedInCart.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE)),
        isResend: true,
      },
    );

    expect(reply).toMatchObject({ status: "failed", view: { state: "sent" } });
    expect(reply).not.toHaveProperty("settled");
    expect(createPurchase).not.toHaveBeenCalled();
  });

  it("前の購入を確かめるとき、カートの取得で Next.js の制御の例外を受けたら、そのまま投げる", async () => {
    const control = new Error("NEXT_REDIRECT:/elsewhere");
    const ref = await leaveOpen();
    createPurchase.mockClear();
    getSignedInCart.mockRejectedValue(control);

    await expect(send({ ref })).rejects.toBe(control);
    expect(createPurchase).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("結果の分からない購入を送り直して 409 で拒まれても、在庫や価格の衝突とは言わず、記録を残す", async () => {
    const ref = await leaveOpen();
    createPurchase.mockImplementation(
      answering(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    expect((await run({ ref })).reply).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.CONFLICT, refetched: true },
      view: { state: "sent", ref },
    });
  });

  it("結果の分からない購入を送り直してクーポンで拒まれたら、結果が分からない失敗に替えても、取り直したことを伝える", async () => {
    const ref = await leaveOpen({ [COUPON_ID_FIELD]: COUPON_ID });
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]), "sent", "refused"),
    );
    refresh.mockClear();

    const { reply } = await run({ ref });

    expect(reply).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.INTERNAL, refetched: true },
      view: { state: "sent", ref },
    });
    expect(reply).not.toHaveProperty("state.fieldErrors.couponId");
    expect(createPurchase).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ idempotencyKey: KEY }),
      COUPON_ID,
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("在庫や価格が確定の瞬間に変わったときは、画面の内容を取り直させて、確かめ直させる", async () => {
    createPurchase.mockImplementation(
      answering(createAppError(ErrorKind.CONFLICT), "sent", "refused"),
    );

    const { state } = await run(formDataOf());

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("在庫か価格"),
      kind: ErrorKind.CONFLICT,
      refetched: true,
    });
    expect(refresh).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("在庫や価格の衝突は、クーポンを名指ししていてもクーポンの拒否として扱わない", async () => {
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.CONFLICT, [PURCHASE_COUPON_FIELD]), "sent", "refused"),
    );

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("在庫か価格"),
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
  });

  it("クーポンを名指しして拒まれたら、候補を取り直させる", async () => {
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]), "sent", "refused"),
    );

    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(refresh).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("クーポンを名指しして拒まれたら、クーポンの欄とフォームの両方へ理由を返す", async () => {
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]), "sent", "refused"),
    );

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      status: "error",
      formError: expect.stringContaining("クーポン"),
      fieldErrors: { couponId: ["このクーポンは使えなくなりました。選び直してください。"] },
      kind: ErrorKind.VALIDATION,
      refetched: true,
    });
  });

  it("クーポンを名指しして拒まれたら、完了へ送らずカートも触らない", async () => {
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.VALIDATION, [PURCHASE_COUPON_FIELD]), "sent", "refused"),
    );

    await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(redirect).not.toHaveBeenCalled();
    expect(removeMyCartItem).not.toHaveBeenCalled();
  });

  it("名指しの無い入力の拒否は、分類ごとの文言で返し候補を取り直させない", async () => {
    createPurchase.mockImplementation(
      answering(createAppError(ErrorKind.VALIDATION), "sent", "refused"),
    );

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.VALIDATION).message,
      status: "error",
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
    expect(state).not.toHaveProperty("refetched");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("クーポン以外の項目を名指しした拒否は、分類ごとの文言で返し候補を取り直させない", async () => {
    createPurchase.mockImplementation(
      answering(rejectedFields(ErrorKind.VALIDATION, ["other"]), "sent", "refused"),
    );

    const { state } = await run(formDataOf({ [COUPON_ID_FIELD]: COUPON_ID }));

    expect(state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.VALIDATION).message,
      status: "error",
    });
    expect(state).not.toHaveProperty("fieldErrors.couponId");
    expect(state).not.toHaveProperty("refetched");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("それ以外の失敗は、分類とその文言を付けて返す", async () => {
    createPurchase.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    expect((await run(formDataOf())).state).toMatchObject({
      formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message,
      kind: ErrorKind.UNAVAILABLE,
      status: "error",
    });
  });

  it("確定で認証が切れていたら、確認画面へ戻る入り直しへ送る", async () => {
    createPurchase.mockImplementation(
      answering(createAppError(ErrorKind.UNAUTHENTICATED), "sent", "refused"),
    );

    expect(await run(formDataOf())).toEqual({ to: "/login?returnUrl=%2Fcheckout" });
    expect(refresh).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("後始末が通らなくても完了へ送る", async () => {
    removeMyCartItem.mockRejectedValue(createAppError(ErrorKind.UNAVAILABLE));

    expect((await run(formDataOf())).to).toBe(COMPLETE_URL);
    expect(warn).toHaveBeenCalled();
  });

  it("後始末で Next.js の制御の例外を受けたら、成立の記録を残してそのまま投げる", async () => {
    const control = new Error("NEXT_REDIRECT:/elsewhere");
    removeMyCartItem.mockRejectedValue(control);

    await expect(send(formDataOf())).rejects.toBe(control);
    expect(warn).not.toHaveBeenCalled();
    expect(await readView(ORDER)).toMatchObject({
      view: { state: "completed", receipt: PURCHASE_ID },
    });
  });

  it("送る前に止まった最初の購入は、分類を付けずに理由を返し、記録を残さない", async () => {
    createPurchase.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect((await run(formDataOf())).reply).toMatchObject({
      status: "failed",
      state: { formError: getDefaultErrorMeta(ErrorKind.UNAVAILABLE).message, kind: undefined },
      view: { state: "none" },
    });
  });

  it.each([
    { when: "送る前", reports: [], left: "none" },
    { when: "送った後", reports: ["sent"], left: "sent" },
  ] as const)(
    "購入を$whenに Next.js の制御の例外を受けたら、失敗にせずそのまま投げ、送ったものだけを記録に残す",
    async ({ reports, left }) => {
      const control = new Error("NEXT_REDIRECT:/elsewhere");
      createPurchase.mockImplementation(answering(control, ...reports));

      await expect(send(formDataOf())).rejects.toBe(control);
      expect(warn).not.toHaveBeenCalled();
      expect(await readView(ORDER)).toMatchObject({ view: { state: left } });
    },
  );

  it("送る前に止まった購入は、原因をログに残す", async () => {
    const cause = new Error("接続できません");
    createPurchase.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE, { cause })));

    await run(formDataOf());

    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      operation: "order",
      cause: "Error: 接続できません",
    });
  });

  it("送って断られた購入は、送る前の失敗としてログに残さない", async () => {
    createPurchase.mockImplementation(
      answering(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
    );

    await run(formDataOf());

    expect(warn).not.toHaveBeenCalled();
  });

  it("結果の分からない購入の送り直しが送る前に止まったら、分類と記録を残す", async () => {
    const ref = await leaveOpen();
    createPurchase.mockImplementation(answering(createAppError(ErrorKind.UNAVAILABLE)));

    expect((await run({ ref })).reply).toMatchObject({
      status: "failed",
      state: { kind: ErrorKind.UNAVAILABLE },
      view: { state: "sent", ref },
    });
  });
});

describe("endOrderAction", () => {
  // ----- 正常系 -----
  it.each([
    ["結果の分からない", ErrorKind.UNAVAILABLE],
    ["同じキーを別の内容に使ったと断られた", ErrorKind.INTERNAL],
  ])("%s購入を終わらせ、次の購入を記録できるようにする", async (_name, kind) => {
    const ref = await leaveOpen({}, kind);

    expect(await endOrderAction(SCREEN.person, [ref])).toMatchObject({
      status: "ended",
      view: { state: "none" },
    });
    expect(
      await reserveOrderAction(
        SCREEN,
        formDataOf({ [IDEMPOTENCY_KEY_FIELD]: "0195f0c2-0000-7000-a000-000000000002" }),
      ),
    ).toMatchObject({ status: "reserved" });
  });

  // ----- 異常系 -----
  it("ログインしていなければ、確認画面へ戻る入り直しへ送る", async () => {
    identifyPerson.mockResolvedValue({ kind: "signed-out" });

    await expect(endOrderAction(SCREEN.person, [])).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnUrl=%2Fcheckout",
    );
  });
});
