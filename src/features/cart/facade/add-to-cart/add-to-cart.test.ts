import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAppError } from "@/errors/app-error";
import { ErrorKind } from "@/errors/error-kind";
import { idleActionState } from "@/model/action-state";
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

    expect(addToMyCart).toHaveBeenCalledWith(SCREEN_PERSON, PRODUCT_ID);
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
    addToMyCart.mockRejectedValueOnce(createAppError(ErrorKind.VIEWER_CHANGED));

    const state = await addToCartAction(idleActionState(), formOf({ productId: PRODUCT_ID }));

    expect(addToMyCart).toHaveBeenCalledExactlyOnceWith({ kind: "unreadable" }, PRODUCT_ID);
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
    addToMyCart.mockRejectedValueOnce(createAppError(ErrorKind.INVALID_ARGUMENT));

    const state = await addToCartAction(
      idleActionState(),
      formOf({ [VIEWER_FIELD]: SCREEN_PERSON.reference, productId: PRODUCT_ID }),
    );

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(state).toMatchObject({ status: "error", formError: "入力内容が正しくありません。" });
  });
});
