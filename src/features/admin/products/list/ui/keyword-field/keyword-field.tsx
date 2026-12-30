"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";

import { SearchFieldClient } from "@/components/design-system/form/search-field-client/search-field-client";
import { SEARCH_FIELD_COMMIT } from "@/components/design-system/form/search-field-client/search-field-client.definition";

import { type AdminProductListConditions, FILTER_KEY, toConditionHref } from "../../query";

/** `AdminProductKeywordField` の props。 */
export type AdminProductKeywordFieldProps = {
  /** いま効いている条件。押しても結果が変わらないかの判断と、飛び先の組み立てに使う。 */
  conditions: AdminProductListConditions;
};

/**
 * 管理側の商品一覧の検索欄。
 *
 * @remarks
 * **打鍵では検索しません。** 理由は
 * [画面要件](../../../../../../../docs/spec/route/admin/products/page.screen.md)（When a Condition Takes Effect）。
 *
 * 入力の保持はこの欄自身が持ちます。まとめて確定する条件が他に無いためで、確定した検索語は
 * URL が持ちます。
 *
 * **URL の変化を「自分が送ったもの」と「外から来たもの」で区別します。** 外から来た変化
 * （chip の解除、戻る操作）でだけ下書きを揃えます。送った覚えは、次に URL が変わるか、待ち終わるか、
 * 戻る・進むで別の語へ移るまで持ちます。移った先の語が送った語と同じでも、応答ではないので揃えます。
 *
 * **空のまま押せるのは、いま検索語が効いているときだけです。**
 *
 * @param props - {@link AdminProductKeywordFieldProps} を受け取る。
 *
 * @see Storybook `Features/Admin/Products/List/KeywordField`
 */
export function AdminProductKeywordField({ conditions }: AdminProductKeywordFieldProps) {
  const router = useRouter();
  const { keyword: appliedKeyword } = conditions;
  const appliedHref = toConditionHref(conditions);
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(appliedKeyword);
  const [seen, setSeen] = useState({ href: appliedHref, keyword: appliedKeyword });
  const [sentHref, setSentHref] = useState<string | null>(null);

  if (seen.href !== appliedHref) {
    setSeen({ href: appliedHref, keyword: appliedKeyword });
    setSentHref(null);

    if (seen.keyword !== appliedKeyword && sentHref !== appliedHref) setDraft(appliedKeyword);
  } else if (!pending && sentHref !== null) {
    setSentHref(null);
  }

  useEffect(() => {
    /** 戻る・進むで別の語へ移ったら、送った覚えを捨てる。 */
    const forgetSent = () => {
      const [keyword = "", ...others] = new URLSearchParams(window.location.search).getAll(
        FILTER_KEY.KEYWORD,
      );
      const arrivedKeyword = others.length === 0 ? keyword.trim() : "";

      if (arrivedKeyword !== appliedKeyword) setSentHref(null);
    };

    // ルーターが復元した一覧を描く前に捨てる。
    window.addEventListener("popstate", forgetSent, { capture: true });

    return () => window.removeEventListener("popstate", forgetSent, { capture: true });
  }, [appliedKeyword]);

  const search = useCallback(
    (value: string) => {
      const href = toConditionHref({ ...conditions, keyword: value.trim() });

      setSentHref(href);
      startTransition(() => router.push(href));
    },
    [conditions, router],
  );

  return (
    <SearchFieldClient
      className="max-w-xs flex-1"
      commit={SEARCH_FIELD_COMMIT.SUBMIT}
      label="商品名・説明で探す"
      onSearch={search}
      onValueChange={setDraft}
      placeholder="商品名・説明で探す"
      submitDisabled={draft.trim() === "" && appliedKeyword === ""}
      value={draft}
    />
  );
}
