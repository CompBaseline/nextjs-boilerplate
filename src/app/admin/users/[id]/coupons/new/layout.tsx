import { type ReactNode, Suspense } from "react";

import { readView } from "@/adapters/server/submission-record/submission-record";
import { COUPON_ISSUE } from "@/app/recorded-submission";
import { ContentContainer } from "@/components/shell/content-container/content-container";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { IssueRecord } from "@/features/admin/users/coupon-new/ui/issue-record/issue-record";
import { AdminUserCouponNewSkeleton } from "@/features/admin/users/coupon-new/ui/skeleton/skeleton";

import { issueActionsFor } from "./issue-actions";

type IssueLayoutProps = {
  params: Promise<{ id: string }>;
  children: ReactNode;
};

/** 発行の記録と、その内側に描く画面の中身。 */
async function IssueSubmission({ children, params }: IssueLayoutProps) {
  const [{ id }, opened] = await Promise.all([params, readView(COUPON_ISSUE)]);

  return (
    <IssueRecord
      actions={issueActionsFor(id)}
      opened={opened}
      operation={COUPON_ISSUE.name}
      target={id}
    >
      {children}
    </IssueRecord>
  );
}

/**
 * 発行の画面の見出しと、発行の記録。
 *
 * @remarks
 * 記録を page に置くと、受給者が見つからない面に替わったときに一緒に消え、結果の分からない発行を
 * 終わらせられなくなります。
 */
export default function AdminUserCouponNewLayout({ children, params }: IssueLayoutProps) {
  return (
    <ContentContainer className="py-8">
      <PageHeader>
        <div>
          <PageHeaderTitle>クーポンの発行</PageHeaderTitle>
          <PageHeaderDescription>
            利用者 1 人に、クーポンを 1 枚発行します。発行は取り消せません。
          </PageHeaderDescription>
        </div>
      </PageHeader>
      <Suspense fallback={<AdminUserCouponNewSkeleton />}>
        <IssueSubmission params={params}>{children}</IssueSubmission>
      </Suspense>
    </ContentContainer>
  );
}
