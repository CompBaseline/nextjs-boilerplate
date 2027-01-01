import type { Metadata } from "next";
import { type ReactNode, Suspense } from "react";
import { readView } from "@/adapters/server/submission-record/submission-record";
import { ContentBoundary } from "@/app/content-boundary";
import { personalPage } from "@/app/personal-page";
import { COUPON_BULK_ISSUE } from "@/app/recorded-submission";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { BULK_ISSUE_HEADING_ID } from "@/features/admin/coupons/bulk-issue/focus-target";
import { BulkIssuePageContent } from "@/features/admin/coupons/bulk-issue/page-content";
import { BulkIssueRecord } from "@/features/admin/coupons/bulk-issue/ui/bulk-issue-record/bulk-issue-record";
import { BulkIssueSkeleton } from "@/features/admin/coupons/bulk-issue/ui/skeleton/skeleton";
import { endBulkIssueAction, reserveBulkIssueAction, sendBulkIssueAction } from "../actions";

const BULK_ISSUE_ACTIONS = {
  reserve: reserveBulkIssueAction,
  send: sendBulkIssueAction,
  end: endBulkIssueAction,
} as const;

export const metadata: Metadata = {
  title: "クーポン一括発行",
  robots: { index: false, follow: false },
};

/** 一括発行の記録と、その内側に描く画面の中身。 */
async function BulkIssueSubmission({ children }: { children: ReactNode }) {
  return (
    <BulkIssueRecord
      actions={BULK_ISSUE_ACTIONS}
      opened={await readView(COUPON_BULK_ISSUE)}
      operation={COUPON_BULK_ISSUE.name}
    >
      {children}
    </BulkIssueRecord>
  );
}

/** 一括発行の記録と、その内側で待つ発行の画面。 */
function AdminBulkIssueContent() {
  return (
    <BulkIssueSubmission>
      <ContentBoundary>
        <Suspense fallback={<BulkIssueSkeleton />}>
          <BulkIssuePageContent actions={BULK_ISSUE_ACTIONS} />
        </Suspense>
      </ContentBoundary>
    </BulkIssueSubmission>
  );
}

const AdminBulkIssuePage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle className="outline-hidden" id={BULK_ISSUE_HEADING_ID} tabIndex={-1}>
          クーポン一括発行
        </PageHeaderTitle>
        <PageHeaderDescription>
          退会していない全利用者へ、同じ条件のクーポンを 1
          枚ずつ発行します。受給者は指定できません。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <BulkIssueSkeleton />,
  content: AdminBulkIssueContent,
});

export default AdminBulkIssuePage;
