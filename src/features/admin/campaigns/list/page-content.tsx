import { type ComponentType, type ReactNode, Suspense } from "react";

import { CAMPAIGN_PAGE_MAX } from "@/adapters/server/api/campaigns";
import type { RawSearchParams } from "@/model/search-params";
import { withScreenSpan } from "@/observability/render-span";
import type { SuspendCampaignAction } from "./form-state";
import { ADMIN_CAMPAIGN_PAGE_SIZE } from "./page-size";
import { toAdminCampaignListLocation } from "./read-location";
import { AdminCampaignResults } from "./results";
import { AdminCampaignListSkeleton } from "./ui/skeleton/skeleton";
import { CampaignSuspension } from "./ui/suspension/suspension";
import { AdminCampaignListView } from "./view";

/** `AdminCampaignListPageContent` の props。 */
export type AdminCampaignListPageContentProps = {
  /** route が受け取った素の検索条件。 */
  searchParams: RawSearchParams;
  /** 状態の判定の基準にする時刻。route が読んで渡す。 */
  now: Date;
  /** 停止の送信先。 */
  suspendAction: SuspendCampaignAction;
  /** 一覧の取得の失敗を受け、再試行を出す境界。 */
  ListBoundary: ComponentType<{ title: string; children: ReactNode }>;
};

/**
 * キャンペーン一覧の URL 解釈と画面の組み立て。
 *
 * @remarks
 * **取り直す範囲をここで区切ります。** 待機の境界を一覧本体だけに掛けるため、配布期間の補足は
 * 取得を待たずに描かれます。
 *
 * **場所が変わったら作り直します**（`key`）。同じ位置に留まったまま中身だけ入れ替わると、前の
 * ページの行や失敗が残ります。
 *
 * **取得の失敗は、停止の結果の内側で受けます。** 外側で受けると、停止の結果も一緒に消えます。
 *
 * **「いま」は受け取ります。** 時計を読む場所は、検証で固定できる route に置きます。
 *
 * @param props - 画面が受け取った検索条件・判定の基準時刻・停止の送信先・一覧の失敗を受ける境界
 */
export const AdminCampaignListPageContent = withScreenSpan(
  "features/admin/campaigns/list/page-content",
  ({ ListBoundary, now, searchParams, suspendAction }: AdminCampaignListPageContentProps) => {
    const location = toAdminCampaignListLocation(searchParams, CAMPAIGN_PAGE_MAX);
    const place = String(location.page);

    return (
      <AdminCampaignListView>
        <CampaignSuspension place={place} suspendAction={suspendAction}>
          <ListBoundary key={place} title="キャンペーンの一覧を表示できませんでした">
            <Suspense fallback={<AdminCampaignListSkeleton />}>
              <AdminCampaignResults
                location={location}
                now={now}
                perPage={ADMIN_CAMPAIGN_PAGE_SIZE}
              />
            </Suspense>
          </ListBoundary>
        </CampaignSuspension>
      </AdminCampaignListView>
    );
  },
);
