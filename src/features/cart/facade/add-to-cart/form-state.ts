import type { ActionState } from "@/model/action-state";
import { hasOpenSubmission, type OpenSubmissionCarrier } from "@/model/open-submission";
import { type PersonalStamp, toViewerValue, type ViewerQuestion } from "@/model/viewer";

type Failure = Extract<ActionState<void>, { readonly status: "error" }>;

/** カートへ入れた結果。失敗は、操作した人の物として出す。 */
export type AddToCartState = OpenSubmissionCarrier &
  (
    | Exclude<ActionState<void>, Failure>
    | (Failure & {
        /** 操作した人。囲む部品へそのまま渡す。ログインしていなければ、確かめ終えるまで見せない。 */
        readonly sentBy: PersonalStamp & { readonly startsHidden: boolean };
      })
  );

/** 入ったか分からないときの文言。もう一度送ると数量が重なるので、先に確かめてもらう。 */
export const ADD_TO_CART_OPEN_MESSAGE =
  "カートに入っているかもしれません。カートを開いて確かめてから、もう一度お試しください。カートが出ていないときは、ページを読み込み直してください。";

/**
 * 結果の分からない追加の履歴を、どの値の物として読み書きするかを決める。
 *
 * @remarks
 * ログインしていない人は、最初の追加でカートができて値が変わります。カートを持つ前の値も本人の物に
 * 含めないと、その追加の履歴が外れます。
 *
 * @param sender - 操作した人
 * @returns 人の値。先頭が、いまの値
 */
export function additionOwners({
  viewer,
  viewedAs,
}: Pick<ViewerQuestion, "viewer" | "viewedAs">): readonly string[] {
  return viewedAs === "guest"
    ? [viewer, toViewerValue({ kind: "guest", reference: null })]
    : [viewer];
}

/**
 * 失敗した人の、その商品の追加に、結果の分からないものが残っているか。
 *
 * @param state - カートへ入れた結果
 * @param productId - 商品
 * @returns 残っていれば true。失敗でなければ false
 */
export function isAdditionOpen(state: AddToCartState, productId: string): boolean {
  return (
    state.status === "error" &&
    additionOwners(state.sentBy).some((viewer) => hasOpenSubmission(state, viewer, productId))
  );
}
