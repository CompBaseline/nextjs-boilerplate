"use client";

import { useEffect } from "react";

/**
 * いまの URL の検索条件を 1 つだけ、履歴を増やさずに書き換える。
 *
 * @remarks
 * 画面は作り直されません。ほかの検索条件は残します。
 *
 * @param key - 検索条件の名前
 * @param value - 書く値。書かない間は null
 */
export function useReplacedQuery(key: string, value: string | null): void {
  useEffect(() => {
    if (value === null) {
      return;
    }

    const url = new URL(window.location.href);
    const written = url.searchParams.getAll(key);

    if (written.length === 1 && written[0] === value) {
      return;
    }

    url.searchParams.set(key, value);
    window.history.replaceState(null, "", url);
  }, [key, value]);
}
