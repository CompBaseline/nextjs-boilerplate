import { getMyCoupons } from "@/adapters/server/api/coupons";
import { withScreenSpan } from "@/observability/render-span";

import type { ClaimCouponActions } from "../form-state";
import { WalletView } from "./view";

/** `WalletPageContent` の props。 */
export type WalletPageContentProps = {
  /** 受け取りを送る Server Action の組。 */
  readonly actions: ClaimCouponActions;
  /** 状態を決める時刻。実時計を読むのは `app` の役目で、ここは受け取るだけにする。 */
  readonly now: Date;
};

/**
 * 保有クーポンを取得して、器へ渡す。
 *
 * @remarks
 * 取得の失敗は握りつぶさずに投げ、route が置く境界に任せる（仕様 How Failure Looks）。
 */
export const WalletPageContent = withScreenSpan(
  "features/coupons/wallet/page-content",
  async ({ actions, now }: WalletPageContentProps) => {
    const coupons = await getMyCoupons();

    return <WalletView actions={actions} coupons={coupons} now={now} />;
  },
);
