import type { ActionState } from "@/model/action-state";
import type { OpenSubmissionCarrier } from "@/model/open-submission";

/**
 * 在庫を動かすフォームが持つ項目。
 *
 * @remarks
 * 向きを含みません。選択肢のどちらかが必ず選ばれている形にしてあり、外れた値が届いたときに
 * 指摘する相手は入力した人ではないためです（画面が壊れているか、送信が組み替えられている）。
 */
export type StockFormField = "quantity";

/**
 * 在庫を動かすフォームの結果。
 *
 * @remarks
 * 成功値を持ちません。成立したら一覧へ送るためです。
 */
export type StockFormState = ActionState<void, StockFormField> & OpenSubmissionCarrier;

/** 在庫が変わったか分からないときの文言。もう一度送ると増減が重なるので、先に確かめてもらう。 */
export const STOCK_OPEN_MESSAGE =
  "在庫が変わっているかもしれません。「読み込み直す」を押して今の在庫を確かめてから、もう一度お試しください。";

/**
 * 在庫を動かす送信先。
 *
 * @remarks
 * **この画面は送信先を自分で決めません。** route が渡します（理由は同 feature の
 * [README](../../README.md#action-return-contract) の Action Return Contract）。
 */
export type AdjustProductStockAction = (
  state: StockFormState,
  formData: FormData,
) => Promise<StockFormState>;

/** 対象そのものが送られてこなかったときの文言。 */
export const STOCK_TARGET_LOST_MESSAGE = "対象の商品が判りません。画面を開き直してください。";

/** 動かす量が数として読めなかったときの文言。 */
export const STOCK_QUANTITY_INVALID_MESSAGE = "1 以上の整数を入力してください。";

/**
 * 増減後の在庫が保持できる範囲を外れると拒まれたときの文言。
 *
 * @remarks
 * カタログの既定文言は分類だけを伝えるもので、直すのが動かす量であることは、この画面でしか
 * 言えません。
 */
export const STOCK_OUT_OF_RANGE_MESSAGE =
  "動かした後の在庫が扱える範囲を外れます。量を見直してください。";
