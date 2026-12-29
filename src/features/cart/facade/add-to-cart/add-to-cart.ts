"use server";

import { revalidatePath } from "next/cache";

import { addToMyCart } from "@/adapters/server/api/cart";
import {
  type ActionState,
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import { toProductId } from "@/model/product/product";
import { readViewerField } from "@/model/viewer";

/** 送信された内容を解けなかったときの文言。 */
const MALFORMED_MESSAGE = "操作を受け付けられませんでした。画面を読み込み直してください。";

/**
 * 商品をカートへ 1 つ入れる。
 *
 * @remarks
 * 既に入っている商品は行を増やさず数量を上げます。
 *
 * 在庫を超えても拒みません。買えるかどうかはバックエンドが明細の事情として返します。
 *
 * @param _previous - `useActionState` が渡す直前の結果。ここでは使いません。
 * @param formData - `productId` と、画面を開いた人の値を含む送信内容。
 * @returns 受け付けた・拒んだ・失敗したのいずれかの結果。
 */
export async function addToCartAction(
  _previous: ActionState<void>,
  formData: FormData,
): Promise<ActionState<void>> {
  const raw = formData.get("productId");

  if (typeof raw !== "string" || raw === "") {
    return failedActionState({ formError: MALFORMED_MESSAGE });
  }

  const productId = toProductId(raw);

  try {
    await addToMyCart(readViewerField(formData), productId);
  } catch (error) {
    return actionStateFromError(error);
  }

  // eslint-disable-next-line project-rules/no-app-wide-revalidate -- 明細は外枠に出る
  revalidatePath("/", "layout");

  return succeededActionState(undefined);
}
