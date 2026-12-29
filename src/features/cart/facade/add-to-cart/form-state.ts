import type { ActionState } from "@/model/action-state";
import type { OpenSubmissionCarrier } from "@/model/open-submission";

/** カートへ入れた結果。 */
export type AddToCartState = ActionState<void> & OpenSubmissionCarrier;

/** 入ったか分からないときの文言。もう一度送ると数量が重なるので、先に確かめてもらう。 */
export const ADD_TO_CART_OPEN_MESSAGE =
  "カートに入っているかもしれません。カートを開いて確かめてから、もう一度お試しください。カートが出ていないときは、ページを読み込み直してください。";
