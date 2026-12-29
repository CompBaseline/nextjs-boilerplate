import { beforeEach, describe, expect, it, vi } from "vitest";
import { attempting } from "@/adapters/server/http/submission-tally.fixture";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
import { hasOpenSubmission } from "@/model/open-submission";
import { VIEWER_FIELD } from "@/model/viewer";
import { SCREEN_PERSON } from "@/model/viewer.fixture";

const { addToMyCart, revalidatePath } = vi.hoisted(() => ({
  addToMyCart: vi.fn(async (): Promise<void> => undefined),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/adapters/server/api/cart", () => ({ addToMyCart }));

import { toProductId } from "@/model/product/product";
import { addToCartAction } from "./add-to-cart";
import { ADD_TO_CART_OPEN_MESSAGE } from "./form-state";

const PRODUCT_ID = toProductId("0195f0c2-0000-7000-8000-000000000001");

/** 送信された内容を解けなかったときの文言。実装が持つリテラルと同じでなければならない。 */
const MALFORMED_MESSAGE = "操作を受け付けられませんでした。画面を読み込み直してください。";

/** 送信された内容を組み立てる。 */
function formOf(entries: Readonly<Record<string, string | Blob>>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(entries)) {
    formData.append(key, value);
  }

  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("addToCartAction", () => {
  // ----- 正常系 -----
  it("画面を開いた人として、商品を 1 つ足す", async () => {
    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(addToMyCart).toHaveBeenCalledWith(SCREEN_PERSON, PRODUCT_ID, expect.any(Function));
    expect(state).toEqual({ status: "success", value: undefined });
  });

  it("成功したとき、外枠まで含めて取り直させる", async () => {
    await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  // ----- 異常系 -----
  it("画面を開いた人の値が無ければ、読めない値として渡し、断られたら取り直させない", async () => {
    addToMyCart.mockImplementationOnce(attempting(createAppError(ErrorKind.VIEWER_CHANGED)));

    const state = await addToCartAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(addToMyCart).toHaveBeenCalledExactlyOnceWith(
      { kind: "unreadable" },
      PRODUCT_ID,
      expect.any(Function),
    );
    expect(state).toMatchObject({ status: "error", kind: ErrorKind.VIEWER_CHANGED });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("商品を指す値が無いとき、送らずに文言を返す", async () => {
    const state = await addToCartAction(idleActionState(), formOf({}));

    expect(addToMyCart).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: MALFORMED_MESSAGE });
  });

  it("商品を指す値が空のとき、送らずに文言を返す", async () => {
    const state = await addToCartAction(idleActionState(), formOf({ productId: "" }));

    expect(addToMyCart).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: MALFORMED_MESSAGE });
  });

  it("文字列でない値が届いたとき、送らずに文言を返す", async () => {
    const state = await addToCartAction(
      idleActionState(),
      formOf({ productId: new Blob([PRODUCT_ID]) }),
    );

    expect(addToMyCart).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: MALFORMED_MESSAGE });
  });

  it("足すのを拒まれたとき、取り直させずに文言を返す", async () => {
    addToMyCart.mockImplementationOnce(
      attempting(createAppError(ErrorKind.INVALID_ARGUMENT), "sent", "refused"),
    );

    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: "入力内容が正しくありません。" });
  });

  it("応答の届かない送信を、その対象の結果が分からないものとして返す", async () => {
    addToMyCart.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it.each([
    { label: "断られた送信", reports: ["sent", "refused"] as const },
    { label: "送る前に止まった送信", reports: [] as const },
  ])("$labelは、結果が分からないものとして返さない", async ({ reports }) => {
    addToMyCart.mockImplementationOnce(
      attempting(createAppError(ErrorKind.UNAVAILABLE), ...reports),
    );

    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(state).toMatchObject({ status: "error" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });

  it("結果の分からない送信が残る対象は、次の送信が断られても残す", async () => {
    addToMyCart
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(
        attempting(createAppError(ErrorKind.PERMISSION_DENIED), "sent", "refused"),
      );

    const open = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );
    const state = await addToCartAction(
      open,
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(state).toMatchObject({ status: "error", kind: ErrorKind.PERMISSION_DENIED });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(true);
  });

  it("結果の分からない送信が残る対象は、成立したら残さない", async () => {
    addToMyCart
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(undefined, "sent", "completed"));

    const open = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );
    const state = await addToCartAction(
      open,
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(state).toMatchObject({ status: "success" });
    expect(hasOpenSubmission(state, SCREEN_PERSON.reference, PRODUCT_ID)).toBe(false);
  });

  it("結果の分からない送信が残る間に、次が送る前に止まっても、先に確かめる文を返す", async () => {
    addToMyCart
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"))
      .mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE)));

    const open = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );
    const state = await addToCartAction(
      open,
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(state).toMatchObject({ status: "error", formError: ADD_TO_CART_OPEN_MESSAGE });
  });

  it("応答の届かない送信では、カートを確かめる文を返し、カートを取り直させる", async () => {
    addToMyCart.mockImplementationOnce(attempting(createAppError(ErrorKind.UNAVAILABLE), "sent"));

    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(state).toMatchObject({
      status: "error",
      formError:
        "カートに入っているかもしれません。カートを開いて確かめてから、もう一度お試しください。カートが出ていないときは、ページを読み込み直してください。",
      kind: ErrorKind.UNAVAILABLE,
    });
    expect(revalidatePath).toHaveBeenCalledExactlyOnceWith("/", "layout");
  });
});
