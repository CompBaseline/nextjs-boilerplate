"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { ConsentBanner } from "@/components/shell/consent-banner/consent-banner";
import { allowsCategory, CONSENT_CATEGORY, shouldAskConsent } from "@/model/consent";
import { decideConsent, useConsentState } from "@/stores/consent-store";

// sample:replace-begin
const POLICY_HREF: string | undefined = "/privacy";
// sample:replace-with
// = const POLICY_HREF: string | undefined = undefined;
// sample:replace-end

/**
 * まだ選ばれていない同意を尋ねる面。導線の行き先を開いている間は出さない。
 *
 * @remarks
 * 面は背面を覆うため、行き先で出すと選ぶ材料を読めません。
 */
function ConsentPrompt() {
  const pathname = usePathname();

  return (
    <ConsentBanner
      onDecide={decideConsent}
      open={pathname !== POLICY_HREF}
      policyHref={POLICY_HREF}
    />
  );
}

/**
 * 同意を尋ね、同意を要する資材をその裏に置く島。
 *
 * @remarks
 * バナーと読み込みの可否を、同じ同意状態のスナップショットから決めます。
 *
 * `children` には、同意を得るまで DOM に置けない資材を渡します。
 */
export function Consent({ children }: Readonly<{ children?: ReactNode }>) {
  const state = useConsentState();

  return (
    <>
      {shouldAskConsent(state) ? <ConsentPrompt /> : null}
      {allowsCategory(state, CONSENT_CATEGORY.optional) ? children : null}
    </>
  );
}
