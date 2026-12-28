import type { ActionState } from "@/model/action-state";
import type { ConflictMeaning } from "@/model/idempotency-key";
import type { RecordedActions } from "@/model/submission-record";

import type { CLAIM_CODE_FIELD } from "./form-names";

/**
 * 受け取りが画面へ返す結果。
 *
 * @remarks
 * 成功しても返す値はありません。受け取った 1 枚は取り直した一覧に現れ、それは同じ往復で再描画
 * される Server Component が持ちます。
 */
export type ClaimCouponFormState = ActionState<void, typeof CLAIM_CODE_FIELD>;

/** コードが空のまま送ろうとしたときの文言。受け取り欄と Server Action が同じ文言を出す。 */
export const EMPTY_CODE_MESSAGE = "キャンペーンコードを入力してください。";

/** 記録できないほど長いコードを断る文言。 */
export const LONG_CODE_MESSAGE = "コードが長すぎるため、送れません。入力を確かめてください。";

/** 受け取りの送信先が、競合（409）を何に充てているか。 */
export const CLAIM_CONFLICT = "in-progress" satisfies ConflictMeaning;

/** 送信を記録してから送る Server Action の組。 */
export type ClaimCouponActions = RecordedActions<ClaimCouponFormState>;
