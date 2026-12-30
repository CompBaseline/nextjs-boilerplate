import { findHeldSeat } from "@/adapters/server/held-submission/held-submission";
import { withScreenSpan } from "@/observability/render-span";

import { REGISTER_OPERATION } from "./form-names";
import {
  RegistrationContinueForm,
  type RegistrationContinueFormProps,
} from "./ui/continue-form/continue-form";
import { RegistrationHeldCleanup } from "./ui/held-cleanup/held-cleanup";

/**
 * 登録が済み、業務ロールがまだ確定していない主体に見せる中身。
 *
 * @remarks
 * 登録の控えをタブから消し、ログイン継続のフォームを出します。
 */
export const RegistrationContinueContent = withScreenSpan(
  "features/account/onboarding/continue-content",
  async (props: RegistrationContinueFormProps) => (
    <>
      <RegistrationHeldCleanup seat={await findHeldSeat(REGISTER_OPERATION)} />
      <RegistrationContinueForm {...props} />
    </>
  ),
);
