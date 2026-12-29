import type { ReactNode } from "react";

import { Button } from "@/components/design-system/action/button/button";
import { BUTTON_VARIANT } from "@/components/design-system/action/button/button.definition";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderDescription,
  PageHeaderTitle,
} from "@/components/shell/page-header/page-header";
import { SIGN_IN_FIELD } from "@/model/sign-in-form";

/** マイページの見出しと操作を配置する。 */
export function MypageHeader({
  actions,
}: {
  /** 認証済みの場合に渡す操作。 */
  readonly actions: ReactNode;
}) {
  return (
    <PageHeader>
      <div>
        <PageHeaderTitle>マイページ</PageHeaderTitle>
        <PageHeaderDescription>登録情報と購入の集計を確認できます。</PageHeaderDescription>
      </div>
      {actions}
    </PageHeader>
  );
}

/** 現在のセッションを終了するためのフォーム。 */
export function MypageLogoutForm({
  formKey,
}: {
  /** 所有ログインで必要なフォームキー。 */
  readonly formKey?: string;
}) {
  return (
    <PageHeaderActions>
      <form action="/api/auth/logout" method="post">
        {formKey !== undefined && (
          <input type="hidden" name={SIGN_IN_FIELD.FORM_KEY} value={formKey} />
        )}
        <Button type="submit" variant={BUTTON_VARIANT.OUTLINE}>
          ログアウトする
        </Button>
      </form>
    </PageHeaderActions>
  );
}
