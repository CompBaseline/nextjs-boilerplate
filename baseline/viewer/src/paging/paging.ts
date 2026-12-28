/** 1 ページに並べる画像の枚数。 */
export const PAGE_SIZE = 20;

/** 一覧の 1 ページ。 */
export type Page = {
  /** 1 から数えたページの番号。 */
  readonly number: number;
  /** ページの数。画像が無くても 1。 */
  readonly count: number;
  /** 先頭の画像の位置。 */
  readonly start: number;
  /** 末尾の画像の、次の位置。 */
  readonly end: number;
};

/**
 * ある画像を含むページを求める。
 *
 * @param index - 画像の位置
 * @param total - 画像の枚数
 * @returns ページ
 */
export function pageOf(index: number, total: number): Page {
  const number = Math.floor(index / PAGE_SIZE);

  return {
    number: number + 1,
    count: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    start: number * PAGE_SIZE,
    end: Math.min(total, (number + 1) * PAGE_SIZE),
  };
}
