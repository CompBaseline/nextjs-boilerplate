"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";

import { addToMyCart, readCartStamp } from "@/adapters/server/api/cart";
import {
  createSubmissionTally,
  type SubmissionTally,
} from "@/adapters/server/http/submission-tally";
import {
  type ActionState,
  actionStateFromError,
  failedActionState,
  succeededActionState,
} from "@/model/action-state";
import { askToCheckFirst, carryOpenSubmissions } from "@/model/open-submission";
import { type ProductId, toProductId } from "@/model/product/product";
import { readViewerField } from "@/model/viewer";

import { ADD_TO_CART_OPEN_MESSAGE, type AddToCartState, additionOwners } from "./form-state";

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
 * @param previous - `useActionState` が渡す直前の結果。
 * @param formData - `productId` と、画面を開いた人の値を含む送信内容。
 * @returns 受け付けた・拒んだ・失敗したのいずれかの結果。
 */
export async function addToCartAction(
  previous: AddToCartState,
  formData: FormData,
): Promise<AddToCartState> {
  const sender = await readCartStamp();
  const submission = createSubmissionTally();
  const state = await addToCart(formData, submission);
  const target = readProductId(formData);
  const owners = additionOwners(sender);
  const carried = carryOpenSubmissions(previous, state, owners, [
    { target, conclusion: submission.conclusion },
  ]);

  const answer = askToCheckFirst(carried, owners, target, ADD_TO_CART_OPEN_MESSAGE);

  return answer.status === "error"
    ? { ...answer, sentBy: { ...sender, startsHidden: sender.viewedAs === "guest" } }
    : answer;
}

/**
 * 送信内容を確かめ、商品をカートへ入れる。
 *
 * @remarks
 * 入ったか分からないときも、外枠の明細を読み直します。古い明細を見て、入っていないと読まれるのを
 * 防ぐためです。
 *
 * @param formData - 送信内容
 * @param submission - この送信の集計
 * @returns 操作の結果
 */
async function addToCart(
  formData: FormData,
  submission: SubmissionTally,
): Promise<ActionState<void>> {
  const productId = readProductId(formData);

  if (productId === null) {
    return failedActionState({ formError: MALFORMED_MESSAGE });
  }

  try {
    await addToMyCart(readViewerField(formData), productId, submission.onAttempt);
  } catch (error) {
    unstable_rethrow(error);

    if (submission.conclusion !== "open") return actionStateFromError(error);

    revalidateCart();

    return actionStateFromError(error, ADD_TO_CART_OPEN_MESSAGE);
  }

  revalidateCart();

  return succeededActionState(undefined);
}

/**
 * 送信された内容から、商品を指す値を取り出す。
 *
 * @param formData - 送信内容
 * @returns 値が無い、または文字列でなければ null
 */
function readProductId(formData: FormData): ProductId | null {
  const value = formData.get("productId");

  return typeof value === "string" && value !== "" ? toProductId(value) : null;
}

/** 外枠に出ている明細を、次の描画で読み直させる。 */
function revalidateCart(): void {
  // eslint-disable-next-line project-rules/no-app-wide-revalidate -- 明細は外枠に出る
  revalidatePath("/", "layout");
}
