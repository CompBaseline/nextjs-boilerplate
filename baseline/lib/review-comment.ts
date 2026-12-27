import type { ImageChange } from "./comparison";

/** コメントを書いたときに見えていた画像の版。`pointer` は置き場のコミット、`sha` は画像の中身の SHA。 */
export type ImageVersion = { readonly pointer: string; readonly sha: string };

/** 画像 1 枚へのコメント。`before` と `after` は、その側に画像が無ければ null。 */
export type ReviewComment = {
  readonly path: string;
  readonly text: string;
  readonly before: ImageVersion | null;
  readonly after: ImageVersion | null;
};

/** 承認した画像と、承認したときの前後の中身。 */
export type AcceptedImage = Pick<ImageChange, "after" | "before" | "path">;

/** 1 回の投稿で送るもの。 */
export type ReviewSubmission = {
  readonly comments: readonly ReviewComment[];
  readonly accepted: readonly AcceptedImage[];
};

/** baseline-approve の判定と、その理由。 */
export type Verdict = { readonly approved: boolean; readonly message: string };

/** 投稿の結果。`commented` は、コメントが PR に付いているか。`verdict` は、ラベルを付けず、付いていることも確かめなかったときは null。 */
export type PostResult = {
  readonly commented: boolean;
  /** 今回、新しく投稿したか。どれも前に投稿したものと同じなら false。 */
  readonly posted: boolean;
  /** 新しく投稿したコメントの件数。 */
  readonly comments: number;
  /** 今回、新しく baseline-approve を付けたか。 */
  readonly labelled: boolean;
  readonly verdict: Verdict | null;
  /** 一部だけの承認を送ったときに、前から付いていた baseline-approve が残っているか。確かめられなければ null。 */
  readonly labelKept: boolean | null;
  readonly failure: string | null;
};

/**
 * ポインターと中身の SHA を、画像の版にまとめる。
 *
 * @param pointer - 置き場のコミット
 * @param sha - 画像の中身の SHA
 * @returns 版。画像が無ければ null
 */
export function versionAt(pointer: string | null, sha: string | null): ImageVersion | null {
  return pointer === null || sha === null ? null : { pointer, sha };
}
