import type { Metadata } from "next";
import { Suspense } from "react";
import { verifyRegistrationSession } from "@/adapters/server/auth/session";
import { HeldSubmissions } from "@/app/held-submissions";
import { RegistrationArea } from "@/app/personal-area";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { MYPAGE_PATH } from "@/features/account/facade/paths/paths";
import { RegistrationContinueContent } from "@/features/account/onboarding/continue-content";
import { OnboardingPageContent } from "@/features/account/onboarding/page-content";
import { OnboardingSkeleton } from "@/features/account/onboarding/ui/skeleton/skeleton";
import { requireUnregisteredUser } from "@/features/account/registration-gate";
import { toSafeReturnUrl } from "@/model/return-url";

export const metadata: Metadata = {
  title: "登録",
  description: "はじめて利用するときに、お届け先などの情報を登録します。",
  robots: { index: false, follow: false },
};

/**
 * 登録の中身。
 *
 * @remarks
 * 検索条件と cookie の読み取りを Suspense の内側に置き、先に画面の殻を配る。
 * @param searchParams - 復帰先の候補と、ログイン継続の再試行を示す検索条件。
 */
async function OnboardingContent({
  searchParams,
}: {
  searchParams: Promise<{ returnUrl?: string; retry?: string }>;
}) {
  const { returnUrl, retry } = await searchParams;
  const pending = await verifyRegistrationSession();
  const destination = toSafeReturnUrl(pending?.returnUrl ?? returnUrl ?? MYPAGE_PATH);
  const status = await requireUnregisteredUser(destination);
  if (pending === null) {
    return null;
  }

  return (
    <RegistrationArea attempt={pending.attempt}>
      {status === "ready" ? (
        <RegistrationContinueContent attempt={pending.attempt} retry={retry === "1"} />
      ) : (
        <OnboardingPageContent
          key={pending.attempt}
          returnUrl={destination}
          attempt={pending.attempt}
        />
      )}
    </RegistrationArea>
  );
}

/**
 * 登録（オンボーディング）。
 *
 * @remarks
 * 登録できる主体には入力フォームを出す。登録が済み、業務ロールがまだ確定していない主体には
 * ログイン継続だけを出す。通常の session を持つ登録済みの主体は復帰先へ送る。
 */
export default function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ returnUrl?: string; retry?: string }>;
}) {
  return (
    <ContentContainer className="py-8">
      <PageHeader>
        <div>
          <PageHeaderTitle>登録</PageHeaderTitle>
          <PageHeaderDescription>
            はじめての利用に必要な情報を登録します。登録が終わると、購入や購入履歴の確認ができます。
          </PageHeaderDescription>
        </div>
      </PageHeader>
      <HeldSubmissions>
        <Suspense fallback={<OnboardingSkeleton />}>
          <OnboardingContent searchParams={searchParams} />
        </Suspense>
      </HeldSubmissions>
    </ContentContainer>
  );
}
