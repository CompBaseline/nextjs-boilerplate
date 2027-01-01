import type { Metadata } from "next";
import { type ReactNode, Suspense } from "react";

import { readView } from "@/adapters/server/submission-record/submission-record";
import { personalPage } from "@/app/personal-page";
import { ORDER } from "@/app/recorded-submission";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { requireRegisteredUser } from "@/features/account/registration-gate";
import { CHECKOUT_HEADING_ID } from "@/features/checkout/confirm/focus-target";
import { CheckoutConfirmPageContent } from "@/features/checkout/confirm/page-content";
import { OrderRecord } from "@/features/checkout/confirm/ui/order-record/order-record";
import { CheckoutConfirmSkeleton } from "@/features/checkout/confirm/ui/skeleton/skeleton";
import { CHECKOUT_PATH } from "@/features/checkout/facade/paths/paths";
import { endOrderAction, reserveOrderAction, sendOrderAction } from "./actions";
import { CheckoutContentBoundary } from "./content-boundary";

const ORDER_ACTIONS = {
  reserve: reserveOrderAction,
  send: sendOrderAction,
  end: endOrderAction,
} as const;

export const metadata: Metadata = {
  title: "購入確認",
  description: "お届け先と注文内容を確かめて、注文を確定できます。",
  robots: { index: false, follow: false },
};

/**
 * 購入確認の中身。
 */
async function CheckoutConfirmContent() {
  await requireRegisteredUser(CHECKOUT_PATH);

  return <CheckoutConfirmPageContent />;
}

/**
 * 購入の記録と、確定の送信を残す境界を、要求ごとに描く。
 *
 * @remarks
 * 要求ごとの値（記録の cookie）を先に読むので、冪等キーは静的に配る HTML に焼き込まれません。
 */
async function CheckoutSubmission({ children }: { children: ReactNode }) {
  const opened = await readView(ORDER);

  return (
    <OrderRecord actions={ORDER_ACTIONS} opened={opened} operation={ORDER.name}>
      <CheckoutContentBoundary actions={ORDER_ACTIONS}>{children}</CheckoutContentBoundary>
    </OrderRecord>
  );
}

/** 購入の記録と、その内側で待つ購入確認。 */
function CheckoutContent() {
  return (
    <CheckoutSubmission>
      <Suspense fallback={<CheckoutConfirmSkeleton />}>
        <CheckoutConfirmContent />
      </Suspense>
    </CheckoutSubmission>
  );
}

/**
 * 購入確認。
 *
 * @remarks
 * 認証の内側にあります。確定認可をここで通します。`proxy.ts` の判定は前捌きです。
 * 登録がまだの主体も止めます。購入を結び付ける先の利用者がまだ無いためです。
 */
const CheckoutPage = personalPage({
  viewedAs: "person",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle className="outline-hidden" id={CHECKOUT_HEADING_ID} tabIndex={-1}>
          購入確認
        </PageHeaderTitle>
        <PageHeaderDescription>
          内容を確かめて注文を確定します。確定するまで購入は成立しません。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <CheckoutConfirmSkeleton />,
  content: CheckoutContent,
});

export default CheckoutPage;
