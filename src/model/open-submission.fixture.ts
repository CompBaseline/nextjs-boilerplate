import { carryOpenSubmissions, type OpenSubmissionCarrier } from "./open-submission";
import { VIEWER_FIELD } from "./viewer";
import { SCREEN_PERSON } from "./viewer.fixture";

/**
 * 結果の分からない送信が残っている結果にする。
 *
 * @typeParam TState - 履歴を載せる前の結果の型
 * @param state - 画面へ返す結果
 * @param target - 操作の対象
 * @param viewer - 送った人の値
 * @returns 送信の履歴を載せた結果
 */
export function withOpenSubmission<TState extends object>(
  state: TState,
  target: string,
  viewer: string = SCREEN_PERSON.reference,
): TState & OpenSubmissionCarrier {
  const formData = new FormData();
  formData.append(VIEWER_FIELD, viewer);

  return carryOpenSubmissions(null, state, formData, [{ target, conclusion: "open" }]);
}
