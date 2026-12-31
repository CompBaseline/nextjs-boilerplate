import type { ActionState } from "@/model/action-state";
import type { ConflictMeaning } from "@/model/idempotency-key";
import type { RecordedActions } from "@/model/submission-record";
import type { COUPON_ID_FIELD } from "./form-fields";

/** 購入の送信先が、競合（409）を何に充てているか。 */
export const PLACE_ORDER_CONFLICT = "in-progress-on-resend" satisfies ConflictMeaning;

/** 確定の結果が名指しし得る項目。 */
type PlaceOrderField = typeof COUPON_ID_FIELD;

/**
 * 見せた内容との違いで、注文を送らずに止まった結果。
 *
 * @remarks
 * 分類（`kind`）は持ちません。何も送っていないため、送信の結果として読まれると、前の確定の結果が
 * まだ分からないときのキーを作り直してしまいます。違いの中身は画面が求めます。
 */
export type ContentChangedState = {
  readonly status: "error";
  readonly formError: string;
  readonly fieldErrors?: never;
  readonly kind?: never;
  readonly contentChanged: true;
  readonly refetched?: never;
};

/** 注文が拒まれ、画面の内容を取り直させた失敗。 */
export type RefetchedFailure = Extract<
  ActionState<string, PlaceOrderField>,
  { readonly status: "error" }
> & { readonly refetched: true };

/**
 * 購入確定の結果。
 *
 * @remarks
 * 成功値は、成立した購入の購入コードです。成立したら完了画面へ送るため、成功した状態はこの画面に
 * 現れません。
 */
export type PlaceOrderFormState =
  | (ActionState<string, PlaceOrderField> & {
      readonly contentChanged?: never;
      readonly refetched?: never;
    })
  | (RefetchedFailure & { readonly contentChanged?: never })
  | ContentChangedState;

/**
 * 結果が分からないまま送り直した確定が、409 で拒まれたときの文言。
 *
 * @remarks
 * 画面を開き直すことも、購入履歴に無ければ買い直すことも勧めません。開き直すと新しい鍵になり、
 * 処理中の注文は履歴に出ないため、どちらも二重の購入になり得ます。
 */
export const PLACE_ORDER_RESEND_CONFLICT_MESSAGE =
  "前回の注文がまだ処理中か、確定するあいだに在庫か価格が変わりました。しばらくしてから、この画面のままもう一度確定してください。成立した注文は購入履歴で確かめられます。";

/** 購入に載る明細が 1 つも無いときの文言。 */
export const NOTHING_TO_ORDER_MESSAGE =
  "購入できる商品がありません。カートの内容を確かめてから、もう一度お試しください。";

/** 送信を記録してから送る Server Action の組。 */
export type PlaceOrderActions = RecordedActions<PlaceOrderFormState>;
