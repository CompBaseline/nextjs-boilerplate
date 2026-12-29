const OPEN_OUTCOME_TITLE = "結果を確認できませんでした";

/**
 * 送信の失敗に付ける見出しを選ぶ。
 *
 * @param isOutcomeOpen - 成立したか分からない送信が残っているか
 * @param failureTitle - 残っていないときの見出し
 * @returns 見出し
 */
export function submissionFailureTitle(isOutcomeOpen: boolean, failureTitle: string): string {
  return isOutcomeOpen ? OPEN_OUTCOME_TITLE : failureTitle;
}
