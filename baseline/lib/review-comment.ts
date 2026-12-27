/** コメントを書いたときに見えていた画像の版。`pointer` は置き場のコミット、`sha` は画像の中身の SHA。 */
export type ImageVersion = { readonly pointer: string; readonly sha: string };

/** 画像 1 枚へのコメント。`before` と `after` は、その側に画像が無ければ null。 */
export type ReviewComment = {
  readonly path: string;
  readonly text: string;
  readonly before: ImageVersion | null;
  readonly after: ImageVersion | null;
};
