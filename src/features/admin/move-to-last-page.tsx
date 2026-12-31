"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** `MoveToLastPage` の props。 */
export type MoveToLastPageProps = {
  /** 最後のページの URL。 */
  href: string;
};

/**
 * 最後のページを越えた番号の場所から、最後のページへ移す。
 *
 * @remarks
 * 一覧の代わりに置きます。越えた番号の場所は履歴に残しません。サーバーの `redirect` を使わないのは、
 * ページの中身ごと外れ、一覧の外側で持つ操作の結果が残らないためです。
 *
 * @param props - {@link MoveToLastPageProps} を参照。
 */
export function MoveToLastPage({ href }: MoveToLastPageProps) {
  const router = useRouter();

  useEffect(() => {
    router.replace(href);
  }, [href, router]);

  return null;
}
