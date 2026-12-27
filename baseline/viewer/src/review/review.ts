import type { Comparison, ImageChange } from "../../../lib/comparison";
import { type ReviewComment, versionAt } from "../../../lib/review-comment";

/** 手元に残すコメント。 */
export type SavedComment = Omit<ReviewComment, "path">;

/** PR 1 件を見ながら書いたもの。どれも画像の位置を鍵にする。`accepted` と `seen` は、そのときの画像の中身を持つので、画像が変わると外れる。 */
export type Review = {
  readonly comments: Readonly<Record<string, SavedComment>>;
  /** 消したコメント。元に戻すために取っておく。 */
  readonly removed: Readonly<Record<string, SavedComment>>;
  readonly accepted: Readonly<Record<string, string>>;
  readonly seen: Readonly<Record<string, string>>;
};

/** まだ何も書いていない状態。 */
export const EMPTY_REVIEW: Review = { comments: {}, removed: {}, accepted: {}, seen: {} };

/**
 * 画像へのコメントを、見えている前後の版と一緒に残す。
 *
 * @param review - いまの内容
 * @param pointers - 比較の前後のポインター
 * @param image - 画像
 * @param text - コメントの文。空なら、コメントを無くす
 * @returns 新しい内容
 */
export function writeComment(
  review: Review,
  pointers: Pick<Comparison, "after" | "before">,
  image: ImageChange,
  text: string,
): Review {
  if (text === "") return { ...review, comments: without(review.comments, image.path) };
  const before = versionAt(pointers.before, image.before);
  const after = versionAt(pointers.after, image.after);

  return {
    ...review,
    comments: { ...review.comments, [image.path]: { text, before, after } },
    removed: without(review.removed, image.path),
  };
}

/**
 * 画像へのコメントを消し、元に戻せるように取っておく。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns 新しい内容
 */
export function removeComment(review: Review, image: ImageChange): Review {
  const comment = review.comments[image.path];
  if (comment === undefined) return review;

  return {
    ...review,
    comments: without(review.comments, image.path),
    removed: { ...review.removed, [image.path]: comment },
  };
}

/**
 * 消したコメントを元に戻す。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns 新しい内容
 */
export function restoreComment(review: Review, image: ImageChange): Review {
  const comment = review.removed[image.path];
  if (comment === undefined) return review;

  return {
    ...review,
    comments: { ...review.comments, [image.path]: comment },
    removed: without(review.removed, image.path),
  };
}

/**
 * 送ったコメントを片付ける。送った後に書き直したものは残す。
 *
 * @param review - いまの内容
 * @param sent - 送ったコメント
 * @returns 新しい内容
 */
export function dropSent(review: Review, sent: readonly ReviewComment[]): Review {
  const comments = { ...review.comments };
  for (const { path, text, before, after } of sent) {
    const kept = comments[path];
    if (kept === undefined || kept.text.trim() !== text) continue;
    if (versionOf(shasOf(kept)) === versionOf(shasOf({ before, after }))) delete comments[path];
  }

  return { ...review, comments };
}

/**
 * 画像の承認を付け外しする。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @param accepted - 承認するか
 * @returns 新しい内容
 */
export function setAccepted(review: Review, image: ImageChange, accepted: boolean): Review {
  return {
    ...review,
    accepted: accepted
      ? { ...review.accepted, [image.path]: versionOf(image) }
      : without(review.accepted, image.path),
  };
}

/**
 * 画像を見たことを残す。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns 新しい内容
 */
export function markSeen(review: Review, image: ImageChange): Review {
  if (isSeen(review, image)) return review;

  return { ...review, seen: { ...review.seen, [image.path]: versionOf(image) } };
}

/**
 * いまの中身の画像を承認しているか。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns 承認していれば true
 */
export function isAccepted(review: Review, image: ImageChange): boolean {
  return review.accepted[image.path] === versionOf(image);
}

/**
 * いまの中身の画像を見たか。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns 見ていれば true
 */
export function isSeen(review: Review, image: ImageChange): boolean {
  return review.seen[image.path] === versionOf(image);
}

/**
 * 画像に、空白だけでないコメントがあるか。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns あれば true
 */
export function hasComment(review: Review, image: ImageChange): boolean {
  return (review.comments[image.path]?.text ?? "").trim() !== "";
}

/**
 * 書いた後に画像が変わった、前の画像へのコメントか。
 *
 * @param review - いまの内容
 * @param image - 画像
 * @returns そうなら true。コメントが無ければ false
 */
export function isOutdated(review: Review, image: ImageChange): boolean {
  const comment = review.comments[image.path];

  return (
    comment !== undefined &&
    hasComment(review, image) &&
    versionOf(shasOf(comment)) !== versionOf(image)
  );
}

/**
 * 送るコメントを、一覧の順に並べる。空白だけのものは送らない。
 *
 * @param review - いまの内容
 * @param images - 比較に出てくる画像
 * @returns 送るコメント
 */
export function outgoingComments(review: Review, images: readonly ImageChange[]): ReviewComment[] {
  return images.flatMap((image) => {
    const comment = review.comments[image.path];
    if (comment === undefined || !hasComment(review, image)) return [];

    return [{ path: image.path, ...comment, text: comment.text.trim() }];
  });
}

/**
 * 前後の版から、中身の SHA だけを取り出す。
 *
 * @param versions - 前後の版
 * @returns 前後の中身。画像の無い側は null
 */
function shasOf({ before, after }: Pick<SavedComment, "after" | "before">) {
  return { before: before?.sha ?? null, after: after?.sha ?? null };
}

/**
 * 画像の前後の中身から、変わったかを見分ける文字を作る。
 *
 * @param image - 画像
 * @returns 見分ける文字
 */
function versionOf({ before, after }: Pick<ImageChange, "after" | "before">): string {
  return `${before ?? ""}..${after ?? ""}`;
}

/**
 * 1 つの鍵を除いた写しを作る。
 *
 * @typeParam Value - 値の型
 * @param record - 元の対応
 * @param key - 除く鍵
 * @returns 写し
 */
function without<Value>(record: Readonly<Record<string, Value>>, key: string) {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}
