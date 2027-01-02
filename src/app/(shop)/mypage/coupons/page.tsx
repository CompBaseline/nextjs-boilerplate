import type { Metadata } from "next";
import { type ReactNode, Suspense } from "react";

import { readView } from "@/adapters/server/submission-record/submission-record";
import { ContentBoundary } from "@/app/content-boundary";
import { personalPage } from "@/app/personal-page";
import { COUPON_CLAIM } from "@/app/recorded-submission";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { getClockConfig } from "@/config/clock/clock.server";
import { requireRegisteredUser } from "@/features/account/registration-gate";
import { COUPONS_PATH } from "@/features/coupons/facade/paths/paths";
import { WALLET_HEADING_ID } from "@/features/coupons/wallet/focus-target";
import { WalletPageContent } from "@/features/coupons/wallet/page-content";
import { ClaimRecord } from "@/features/coupons/wallet/ui/claim-record/claim-record";
import { WalletSkeleton } from "@/features/coupons/wallet/ui/skeleton/skeleton";

import { endClaimAction, reserveClaimAction, sendClaimAction } from "./actions";

const CLAIM_ACTIONS = {
  reserve: reserveClaimAction,
  send: sendClaimAction,
  end: endClaimAction,
} as const;

export const metadata: Metadata = {
  title: "クーポン",
  description: "受け取ったクーポンと、その状態を確認できます。",
  robots: { index: false, follow: false },
};

/**
 * 保有クーポンの中身。
 *
 * @remarks
 * **登録済みかの判定と「いま」を読むのは穴の内側です。** 実時計はプリレンダーの最中には値が
 * 定まらないため、要求ごとの値（登録の判定が読む cookie）を待った後に読みます。順序を入れ替えると、プリレンダーの最中に実時計を読みます。
 *
 * **「いま」をここで読んで渡します。** 状態の判定に使う時刻を `features` の中で読むと、検証で
 * 固定できません（`config/clock`）。
 */
async function WalletContent() {
  await requireRegisteredUser(COUPONS_PATH);

  return <WalletPageContent actions={CLAIM_ACTIONS} now={getClockConfig().now()} />;
}

/** 受け取りの記録と、その内側に描く画面の中身。 */
async function WalletRecord({ children }: { children: ReactNode }) {
  return (
    <ClaimRecord
      actions={CLAIM_ACTIONS}
      opened={await readView(COUPON_CLAIM)}
      operation={COUPON_CLAIM.name}
    >
      {children}
    </ClaimRecord>
  );
}

/** 受け取りの記録と、その内側で待つ保有クーポン。 */
function CouponsContent() {
  return (
    <WalletRecord>
      <ContentBoundary>
        <Suspense fallback={<WalletSkeleton />}>
          <WalletContent />
        </Suspense>
      </ContentBoundary>
    </WalletRecord>
  );
}

/**
 * 保有クーポンの一覧と、キャンペーンコードでの受け取り。
 *
 * @remarks
 * マイページとは独立したルートです。一覧と受け取り欄を同じ画面に置く理由は
 * `docs/spec/route/shop/mypage/coupons/page.screen.md`。
 */
const CouponsPage = personalPage({
  viewedAs: "person",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle className="outline-hidden" id={WALLET_HEADING_ID} tabIndex={-1}>
          クーポン
        </PageHeaderTitle>
        <PageHeaderDescription>
          受け取ったクーポンと、その状態を確認できます。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <WalletSkeleton />,
  content: CouponsContent,
});

export default CouponsPage;
