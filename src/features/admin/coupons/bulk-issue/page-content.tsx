import { getProductCategories } from "@/adapters/server/api/product-masters";
import { withScreenSpan } from "@/observability/render-span";
import { toMasterOptions } from "../../master-option";
import type { BulkIssueActions } from "./form-state";
import { BulkIssueView } from "./view";

export type BulkIssuePageContentProps = {
  /** 確認から発行を送る Server Action の組。 */
  readonly actions: BulkIssueActions;
};

/** 対象のカテゴリを取得し、一括発行画面へ候補を渡す。 */
export const BulkIssuePageContent = withScreenSpan(
  "features/admin/coupons/bulk-issue/page-content",
  async ({ actions }: BulkIssuePageContentProps) => {
    const categories = await getProductCategories();
    return <BulkIssueView categoryOptions={toMasterOptions(categories)} actions={actions} />;
  },
);
