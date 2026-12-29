import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { clearMyCart, removeMyCartItem, setMyCartItem, revalidatePath } = vi.hoisted(() => ({
  clearMyCart: vi.fn(async (): Promise<void> => undefined),
  removeMyCartItem: vi.fn(async (): Promise<void> => undefined),
  setMyCartItem: vi.fn(async (): Promise<void> => undefined),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/adapters/server/api/cart", () => ({ clearMyCart, removeMyCartItem, setMyCartItem }));

import { clearCartAction, removeCartItemAction, setCartItemQuantityAction } from "./actions";
import { CART_TARGET } from "./cart-target";

const PRODUCT_ID = "0195f0c2-0000-7000-8000-000000000001";

/** 送信された内容を解けなかったときの文言。実装が持つリテラルと同じでなければならない。 */
const MALFORMED_MESSAGE = "操作を受け付けられませんでした。画面を読み込み直してください。";

/** 送信された内容を組み立てる。 */
function formOf(entries: Readonly<Record<string, string>>): FormData {
  const formData = new FormData();
  formData.append(VIEWER_FIELD, SCREEN_PERSON.reference);

  for (const [key, value] of Object.entries(entries)) {
    formData.append(key, value);
  }

  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("setCartItemQuantityAction", () => {
  // ----- 正常系 -----
  it("受け取った数量をそのまま設定する", async () => {
    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "4" }),
    );

    expect(setMyCartItem).toHaveBeenCalledWith(SCREEN_PERSON, PRODUCT_ID, 4, expect.any(Function));
    expect(state).toEqual({ status: "success", value: undefined });
  });

  it("成功したとき、外枠まで含めて取り直させる", async () => {
    await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  // ----- 異常系 -----
  it("商品を指す値が無いとき、送らずに文言を返す", async () => {
    const state = await setCartItemQuantityAction(idleActionState(), formOf({ quantity: "1" }));

    expect(setMyCartItem).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: MALFORMED_MESSAGE });
  });

  it("数量の項目が無いとき、送らずに文言を返す", async () => {
    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID }),
    );

    expect(setMyCartItem).not.toHaveBeenCalled();
    expect(state).toMatchObject({
      status: "error",
      formError: MALFORMED_MESSAGE,
      productId: PRODUCT_ID,
    });
  });

  it("数量が整数として読めないとき、送らずに文言を返す", async () => {
    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "たくさん" }),
    );

    expect(setMyCartItem).not.toHaveBeenCalled();
    expect(state).toMatchObject({
      status: "error",
      formError: MALFORMED_MESSAGE,
      productId: PRODUCT_ID,
    });
  });

  it("バックエンドが拒んだとき、分類に応じた文言を返し取り直させない", async () => {
    setMyCartItem.mockImplementationOnce(
      attempting(createAppError(ErrorKind.INVALID_ARGUMENT), "sent", "refused"),
    );

    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(state).toMatchObject({
      status: "error",
      formError: "入力内容が正しくありません。",
      productId: PRODUCT_ID,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    setMyCartItem.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    setMyCartItem.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    setMyCartItem
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );
    const state = await setCartItemQuantityAction(
      open,
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    setMyCartItem
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await setCartItemQuantityAction(
      idleActionState(),
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );
    const state = await setCartItemQuantityAction(
      open,
      formOf({ productId: PRODUCT_ID, quantity: "1" }),
    );

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });
});

describe("removeCartItemAction", () => {
  // ----- 正常系 -----
  it("対象の明細を取り除き、取り直させる", async () => {
    const state = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(removeMyCartItem).toHaveBeenCalledWith(SCREEN_PERSON, PRODUCT_ID, expect.any(Function));
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(state).toEqual({ status: "success", value: undefined });
  });

  // ----- 異常系 -----
  it("商品を指す値が無いとき、送らずに文言を返す", async () => {
    const state = await removeCartItemAction(idleActionState(), formOf({}));

    expect(removeMyCartItem).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: MALFORMED_MESSAGE });
  });

  it("バックエンドが落ちたとき文言を返す", async () => {
    removeMyCartItem.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(state).toMatchObject({
      status: "error",
      formError: "現在サービスを利用できません。しばらくしてから再試行してください。",
      productId: PRODUCT_ID,
    });
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    removeMyCartItem.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"),
    );

    const state = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    removeMyCartItem.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    removeMyCartItem
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));
    const state = await removeCartItemAction(open, formOf({ productId: PRODUCT_ID }));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    removeMyCartItem
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await removeCartItemAction(idleActionState(), formOf({ productId: PRODUCT_ID }));
    const state = await removeCartItemAction(open, formOf({ productId: PRODUCT_ID }));

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });
});

describe("clearCartAction", () => {
  // ----- 正常系 -----
  it("カートを空にして取り直させる", async () => {
    const state = await clearCartAction(idleActionState(), formOf({}));

    expect(clearMyCart).toHaveBeenCalledExactlyOnceWith(SCREEN_PERSON, expect.any(Function));
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(state).toEqual({ status: "success", value: undefined });
  });

  // ----- 異常系 -----
  it("バックエンドが落ちたとき文言を返す", async () => {
    clearMyCart.mockImplementationOnce(attempting(createAppError(ErrorKind.INTERNAL), "sent"));

    const state = await clearCartAction(idleActionState(), formOf({}));

    expect(state).toMatchObject({
      status: "error",
      formError: "問題が発生しました。時間をおいて再試行してください。",
    });
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    clearMyCart.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await clearCartAction(idleActionState(), formOf({}));

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, CART_TARGET)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    clearMyCart.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await clearCartAction(idleActionState(), formOf({}));

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, CART_TARGET)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    clearMyCart
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await clearCartAction(idleActionState(), formOf({}));
    const state = await clearCartAction(open, formOf({}));

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, CART_TARGET)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    clearMyCart
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await clearCartAction(idleActionState(), formOf({}));
    const state = await clearCartAction(open, formOf({}));

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, CART_TARGET)).toBe(false);
  });
});
