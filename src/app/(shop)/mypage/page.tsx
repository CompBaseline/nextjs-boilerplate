import type { Metadata } from "next";
import { Suspense } from "react";
import { ScreenViewer } from "@/app/screen-viewer";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import { MYPAGE_PATH } from "@/features/account/facade/paths/paths";
import { MypageHeader } from "@/features/account/mypage/header";
import { MypagePageContent } from "@/features/account/mypage/page-content";
import { MypageSkeleton } from "@/features/account/mypage/ui/skeleton/skeleton";
import { requireRegisteredUser } from "@/features/account/registration-gate";
import { MypageLogout } from "./mypage-logout";

export const metadata: Metadata = {
  title: "マイページ",
  description: "登録情報と購入の集計を確認できます。",
  robots: { index: false, follow: false },
};

/**
 * マイページの中身。
 */
async function MypageContent() {
  await requireRegisteredUser(MYPAGE_PATH);

  return (
    <ScreenViewer>
      <MypagePageContent />
    </ScreenViewer>
  );
}

/**
 * マイページ。
 *
 * @remarks
 * 確定認可をここで通します。`proxy.ts` の判定は前捌きです。
 */
export default function MypagePage() {
  return (
    <ContentContainer className="py-8">
      <MypageHeader
        actions={
          <Suspense fallback={null}>
            <MypageLogout />
          </Suspense>
        }
      />
      <Suspense fallback={<MypageSkeleton />}>
        <MypageContent />
      </Suspense>
    </ContentContainer>
  );
}
