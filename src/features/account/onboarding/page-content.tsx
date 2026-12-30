import { getPrefectures } from "@/adapters/server/api/prefectures";
import { findHeldSeat } from "@/adapters/server/held-submission/held-submission";
import type { SafeReturnUrl } from "@/model/return-url";
import { withScreenSpan } from "@/observability/render-span";
import { REGISTER_OPERATION } from "./form-names";
import { OnboardingView } from "./view";

type OnboardingPageContentProps = {
  /** 登録を終えた利用者を戻す先。 */
  readonly returnUrl: SafeReturnUrl;
  readonly attempt: string;
};

/**
 * 登録の取得と組み立て。
 *
 * @remarks
 * 取るのは都道府県のマスタだけです。**まだ利用者の記録が無い**ので、埋めておける値がありません。
 */
export const OnboardingPageContent = withScreenSpan(
  "features/account/onboarding/page-content",
  async ({ returnUrl, attempt }: OnboardingPageContentProps) => {
    const [prefectures, seat] = await Promise.all([
      getPrefectures(),
      findHeldSeat(REGISTER_OPERATION),
    ]);

    return (
      <OnboardingView
        prefectures={prefectures}
        returnUrl={returnUrl}
        attempt={attempt}
        seat={seat}
      />
    );
  },
);
