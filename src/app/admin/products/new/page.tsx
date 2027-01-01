import type { Metadata } from "next";
import { personalPage } from "@/app/personal-page";
import { ScreenViewer } from "@/app/screen-viewer";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { MAX_UPLOAD_BYTES } from "@/config/http/http.client";
import { AdminProductCreatePageContent } from "@/features/admin/products/new/page-content";
import { AdminProductCreateSkeleton } from "@/features/admin/products/new/ui/skeleton/skeleton";
import { createProductAction, uploadProductImageAction } from "../actions";

export const metadata: Metadata = {
  title: "商品の新規作成",
  robots: { index: false, follow: false },
};

/** 商品を作るフォーム。 */
function AdminProductNewContent() {
  return (
    <ScreenViewer>
      <AdminProductCreatePageContent
        createAction={createProductAction}
        maxUploadBytes={MAX_UPLOAD_BYTES}
        uploadAction={uploadProductImageAction}
      />
    </ScreenViewer>
  );
}

/**
 * 商品を作る画面。
 */
const AdminProductNewPage = personalPage({
  viewedAs: "admin",
  heading: (
    <PageHeader>
      <div>
        <PageHeaderTitle>商品の新規作成</PageHeaderTitle>
        <PageHeaderDescription>
          基本情報から公開までを順に入力します。登録すると一覧へ戻ります。
        </PageHeaderDescription>
      </div>
    </PageHeader>
  ),
  fallback: <AdminProductCreateSkeleton />,
  content: AdminProductNewContent,
});

export default AdminProductNewPage;
