import { Button } from "@/components/design-system/action/button/button";
import { REGISTRATION_ATTEMPT_FIELD } from "@/model/user/registration";
import { withPartSpan } from "@/observability/render-span";

/** {@link RegistrationContinueForm} の props。 */
export type RegistrationContinueFormProps = {
  /** 登録用の session が持つ試行。受ける側が、いまの session の試行と照合する。 */
  readonly attempt: string;
  /** ログインを完了できずに戻ってきたか。true なら再試行の案内を出す。 */
  readonly retry: boolean;
};

/** 登録が済み、業務ロールがまだ確定していない主体が、ログインを続けるためのフォーム。 */
export const RegistrationContinueForm = withPartSpan(
  "features/account/onboarding/ui/continue-form/continue-form",
  ({ attempt, retry }: RegistrationContinueFormProps) => (
    <form action="/api/auth/callback" method="post" className="space-y-4">
      <input type="hidden" name={REGISTRATION_ATTEMPT_FIELD} value={attempt} />
      {retry ? <p>ログインを完了できませんでした。もう一度お試しください。</p> : null}
      <Button type="submit">ログインを続ける</Button>
    </form>
  ),
);
