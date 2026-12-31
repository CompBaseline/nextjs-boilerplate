import { Alert, AlertDescription, AlertTitle } from "@/components/design-system/status/alert/alert";
import { ErrorKind } from "@/errors/error-kind";
import { withPartSpan } from "@/observability/render-span";
import type { RowActionAnswer } from "../../../../use-row-action-state";
import { SUSPEND_RESEND_CONFLICT_MESSAGE, type SuspendCampaignState } from "../../form-state";

/** `SuspendFeedback` の props。 */
export type SuspendFeedbackProps = {
  /** まだ下げていない停止の結果。新しい順。 */
  answers: readonly RowActionAnswer<SuspendCampaignState>[];
};

/**
 * 停止の失敗に付ける見出しを選ぶ。
 *
 * @param answer - 失敗した停止の結果と、それが答えた行
 * @returns 見出し
 */
function failureTitle({ label, outcomeOpen }: RowActionAnswer<SuspendCampaignState>): string {
  if (label === null) return "配布を停止できませんでした";

  return outcomeOpen
    ? `${label} の停止の結果を確認できませんでした`
    : `${label} の配布を停止できませんでした`;
}

/**
 * 停止の失敗の本文を選ぶ。
 *
 * @param answer - 失敗した停止の結果と、それが答えた行
 * @param formError - 送信先が返した文言
 * @returns 本文
 */
function failureDescription(answer: RowActionAnswer<SuspendCampaignState>, formError: string) {
  const isResendConflict =
    answer.outcomeOpen &&
    answer.result.status === "error" &&
    answer.result.kind === ErrorKind.CONFLICT;

  return isResendConflict && answer.label !== null
    ? `${answer.label} ${SUSPEND_RESEND_CONFLICT_MESSAGE}`
    : formError;
}

/**
 * 配布を停止した結果の報せ。
 *
 * @remarks
 * **一覧の上に置きます。** 確認の面は結果が返ると閉じるので、その中に出した文言は一緒に
 * 消えます。成立と理由のある失敗を、渡された順に並べます。
 *
 * @param props - {@link SuspendFeedbackProps} を参照。
 * @see Storybook `Features/Admin/Campaigns/List/SuspendFeedback`
 */
export const SuspendFeedback = withPartSpan(
  "features/admin/campaigns/list/ui/suspend-feedback/suspend-feedback",
  ({ answers }: SuspendFeedbackProps) =>
    answers.map((answer) => {
      const { order, result } = answer;

      if (result.status === "success") {
        return (
          <Alert key={order}>
            <AlertTitle className="break-all">{result.value.code} の配布を停止しました</AlertTitle>
            <AlertDescription>
              すでに配ったクーポンは無効にならず、受け取った人はそのまま使えます。
            </AlertDescription>
          </Alert>
        );
      }

      if (result.status === "error" && result.formError !== null) {
        return (
          <Alert key={order} variant="destructive">
            <AlertTitle className="break-all">{failureTitle(answer)}</AlertTitle>
            <AlertDescription className="break-all">
              {failureDescription(answer, result.formError)}
            </AlertDescription>
          </Alert>
        );
      }

      return null;
    }),
);
