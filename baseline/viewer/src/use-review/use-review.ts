import { useCallback, useEffect, useState } from "react";

import { EMPTY_REVIEW, type Review } from "../review/review";

/** いまの内容から次の内容を作って、入れ替える。 */
export type ChangeReview = (change: (review: Review) => Review) => void;

/** PR 1 件について書いたものと、その変え方。 */
export type ReviewState = {
  readonly review: Review;
  readonly changeReview: ChangeReview;
  /** 最後の変更を、このブラウザーに保存できたか。 */
  readonly saved: boolean;
};

/**
 * PR を見ながら書いたものを、変えるたびにこのブラウザーへ残す。ほかのタブで変えた内容も取り込む。
 *
 * @param repository - PR のあるリポジトリ。違うリポジトリの同じ番号と混ざらないように、保存先の名前に使う
 * @param pullRequest - PR の番号
 * @returns 書いたものと、その変え方
 */
export function useReview(repository: string, pullRequest: number): ReviewState {
  const key = `vrt-compare-review:${repository}#${pullRequest}`;
  const [review, setReview] = useState(() => readReview(key));
  const [saved, setSaved] = useState(true);
  const changeReview = useCallback<ChangeReview>((change) => setReview(change), []);

  useEffect(() => {
    setSaved(saveReview(key, review));
  }, [key, review]);

  useEffect(() => {
    /**
     * ほかのタブで変えた内容を取り込む。
     *
     * @param event - 保存先が変わった知らせ
     */
    const follow = (event: StorageEvent) => {
      if (event.key === key) setReview(parseReview(event.newValue));
    };
    window.addEventListener("storage", follow);

    return () => window.removeEventListener("storage", follow);
  }, [key]);

  return { review, changeReview, saved };
}

/**
 * 残してある内容を読む。
 *
 * @param key - 保存先の名前
 * @returns 内容。読み出せなければ空
 */
function readReview(key: string): Review {
  try {
    return parseReview(window.localStorage.getItem(key));
  } catch {
    return EMPTY_REVIEW;
  }
}

/**
 * 内容を残す。
 *
 * @param key - 保存先の名前
 * @param review - 内容
 * @returns 残せたら true
 */
function saveReview(key: string, review: Review): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(review));
    return true;
  } catch {
    return false;
  }
}

/**
 * 残してある文字を、内容として読む。
 *
 * @param text - 残してある文字
 * @returns 内容。読めなければ空
 */
function parseReview(text: string | null): Review {
  try {
    const stored: unknown = JSON.parse(text ?? "null");

    return stored !== null && typeof stored === "object"
      ? { ...EMPTY_REVIEW, ...stored }
      : EMPTY_REVIEW;
  } catch {
    return EMPTY_REVIEW;
  }
}
