import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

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

const version = z.object({ pointer: z.string(), sha: z.string() }).nullable();

const comment = z.object({ text: z.string(), before: version, after: version }).optional();

const entry = z.object({
  comments: comment,
  removed: comment,
  accepted: z.string().optional(),
  seen: z.string().optional(),
});

/** 画像 1 枚について残すもの。保存先には、画像ごとに分けて置く。1 つにまとめると、別のタブが後から保存したときに、ほかの画像の分を消す。 */
type Entry = z.infer<typeof entry>;

/** 保存できていないもの。別の PR へ移って戻っても残す。 */
const unsaved = new Map<string, Entry>();

/**
 * PR を見ながら書いたものを、変えるたびにこのブラウザーへ残す。ほかのタブで変えた内容も取り込む。
 *
 * @param repository - PR のあるリポジトリ。違うリポジトリの同じ番号と混ざらないように、保存先の名前に使う
 * @param pullRequest - PR の番号
 * @returns 書いたものと、その変え方
 */
export function useReview(repository: string, pullRequest: number): ReviewState {
  const prefix = `vrt-compare-review:${repository}#${pullRequest}:`;
  const [review, setReview] = useState(() => readReview(prefix));
  const [saved, setSaved] = useState(() => isAllSaved(prefix));
  const latest = useRef(review);

  const changeReview = useCallback<ChangeReview>(
    (change) => {
      keepUnreadable(prefix, latest.current);
      const previous = readReview(prefix);
      let next = change(previous);
      for (const path of pathsIn(previous, next)) {
        const [key, before] = [`${prefix}${path}`, entryAt(previous, path)];
        let after = entryAt(next, path);
        if (JSON.stringify(after) === JSON.stringify(before)) continue;
        if (before.comments && !after.comments && !after.removed) {
          const stored = change(withEntry(EMPTY_REVIEW, path, storedEntry(key) ?? {}));
          const { comments, removed } = entryAt(stored, path);
          after = { ...after, comments, removed };
          next = withEntry(next, path, after);
        }
        saveEntry(key, after);
      }
      latest.current = next;
      setReview(next);
      setSaved(isAllSaved(prefix));
    },
    [prefix],
  );

  useEffect(() => {
    /**
     * ほかのタブで変えた内容を取り込む。
     *
     * @param event - 保存先が変わった知らせ
     */
    const follow = ({ key }: StorageEvent) => {
      if (!key?.startsWith(prefix)) return;
      keepUnreadable(prefix, latest.current);
      latest.current = readReview(prefix);
      setReview(latest.current);
      setSaved(isAllSaved(prefix));
    };
    window.addEventListener("storage", follow);

    return () => window.removeEventListener("storage", follow);
  }, [prefix]);

  return { review, changeReview, saved };
}

/**
 * PR について残してあるものを読む。
 *
 * @param prefix - その PR の保存先の名前の始まり
 * @returns 内容
 */
function readReview(prefix: string): Review {
  const keys = new Set([...storedKeys(), ...unsaved.keys()]);

  return [...keys]
    .filter((key) => key.startsWith(prefix))
    .reduce((review, key) => {
      const stored = unsaved.get(key) ?? storedEntry(key) ?? {};

      return withEntry(review, key.slice(prefix.length), stored);
    }, EMPTY_REVIEW);
}

/**
 * 見せている内容のうち、保存先が読めなくなった画像の分を、保存できていないものとして持つ。
 *
 * @param prefix - その PR の保存先の名前の始まり
 * @param shown - 見せている内容
 */
function keepUnreadable(prefix: string, shown: Review): void {
  for (const path of pathsIn(shown)) {
    const key = `${prefix}${path}`;
    if (!unsaved.has(key) && storedEntry(key) === null) unsaved.set(key, entryAt(shown, path));
  }
}

/**
 * 保存先にある画像 1 枚の分を読む。
 *
 * @param key - 保存先の名前
 * @returns 内容。読めなければ null
 */
function storedEntry(key: string): Entry | null {
  try {
    return parseEntry(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

/**
 * 保存先にある名前を並べる。
 *
 * @returns 名前。保存先を使えなければ空
 */
function storedKeys(): string[] {
  try {
    return Object.keys(window.localStorage);
  } catch {
    return [];
  }
}

/**
 * 画像 1 枚の分を残す。
 *
 * @remarks
 * いまある内容を読めないときは、上書きせずに、保存できていないものとして持つ。
 *
 * @param key - 保存先の名前
 * @param next - 残すもの
 */
function saveEntry(key: string, next: Entry): void {
  try {
    if (storedEntry(key) === null) throw new Error("unreadable");
    if (Object.values(next).every((value) => value === undefined)) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(next));
    }
    unsaved.delete(key);
  } catch {
    unsaved.set(key, next);
  }
}

/**
 * PR について書いたものを、全部保存できているか。
 *
 * @param prefix - その PR の保存先の名前の始まり
 * @returns できていれば true
 */
function isAllSaved(prefix: string): boolean {
  return ![...unsaved.keys()].some((key) => key.startsWith(prefix));
}

/**
 * 残してある文字を読む。
 *
 * @param text - 文字。何も無ければ null
 * @returns 内容。読めなければ null
 */
function parseEntry(text: string | null): Entry | null {
  try {
    return text === null ? {} : (entry.safeParse(JSON.parse(text)).data ?? null);
  } catch {
    return null;
  }
}

/**
 * 内容に出てくる画像を集める。
 *
 * @param reviews - 内容
 * @returns 画像の位置
 */
function pathsIn(...reviews: readonly Review[]): ReadonlySet<string> {
  return new Set(
    reviews.flatMap((review) => Object.values(review).flatMap((record) => Object.keys(record))),
  );
}

/**
 * 画像 1 枚の分を取り出す。
 *
 * @param review - 内容
 * @param path - 画像の位置
 * @returns その画像の分
 */
function entryAt({ comments, removed, accepted, seen }: Review, path: string): Entry {
  return {
    comments: comments[path],
    removed: removed[path],
    accepted: accepted[path],
    seen: seen[path],
  };
}

/**
 * 画像 1 枚の分を入れ替える。
 *
 * @param review - 内容
 * @param path - 画像の位置
 * @param next - 入れるもの
 * @returns 入れ替えた内容
 */
function withEntry(review: Review, path: string, next: Entry): Review {
  return {
    comments: withValue(review.comments, path, next.comments),
    removed: withValue(review.removed, path, next.removed),
    accepted: withValue(review.accepted, path, next.accepted),
    seen: withValue(review.seen, path, next.seen),
  };
}

/**
 * 画像 1 枚の値を入れ替える。
 *
 * @param record - 画像ごとの値
 * @param path - 画像の位置
 * @param value - 入れる値。消すなら undefined
 * @returns 入れ替えたもの
 */
function withValue<Value>(
  record: Readonly<Record<string, Value>>,
  path: string,
  value: Value | undefined,
): Readonly<Record<string, Value>> {
  if (value !== undefined) return { ...record, [path]: value };

  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== path));
}
