import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { withPartSpan } from "@/observability/render-span";
import type { WithdrawUserState } from "../../form-state";

/** `WithdrawFeedback` の props。 */
export type WithdrawFeedbackProps = {
  /** 直前の退会の結果。 */
  state: WithdrawUserState;
  /** 同じ利用者に、結果の分からない退会が残っているか。 */
  isOutcomeOpen: boolean;
};

/**
 * 退会の失敗に付ける見出しを選ぶ。
 *
 * @param name - 退会させようとした利用者の呼び名。読めなければ undefined
 * @param isOutcomeOpen - 同じ利用者に、結果の分からない退会が残っているか
 * @returns 見出し
 */
function failureTitle(name: string | undefined, isOutcomeOpen: boolean): string {
  if (name === undefined) return "退会させられませんでした";

  return isOutcomeOpen
    ? `${name} の退会の結果を確認できませんでした`
    : `${name} を退会させられませんでした`;
}

/**
 * 退会させた結果の報せ。
 *
 * @remarks
 * **一覧の上に置きます。**確認の面は結果が返ると閉じるので、その中に出した文言は一緒に消えます。
 * 退会が成立した行は「有効」で絞り込んでいれば一覧からも消えるため、何が起きたかを残せる場所が
 * 一覧の外側にしかありません。
 *
 * @see Storybook `Features/Admin/Users/List/WithdrawFeedback`
 */
export const WithdrawFeedback = withPartSpan(
  "features/admin/users/list/ui/withdraw-feedback/withdraw-feedback",
  ({ state, isOutcomeOpen }: WithdrawFeedbackProps) => {
    if (state.status === "success") {
      return (
        <Alert>
          <AlertTitle>{state.value.name} を退会させました</AlertTitle>
          <AlertDescription>
            関連データの処理や一覧への反映には時間がかかることがあります。
          </AlertDescription>
        </Alert>
      );
    }

    if (state.status === "error" && state.formError !== null) {
      return (
        <Alert variant="destructive">
          <AlertTitle>{failureTitle(state.target?.name, isOutcomeOpen)}</AlertTitle>
          <AlertDescription>{state.formError}</AlertDescription>
        </Alert>
      );
    }

    return null;
  },
);
