/** ポータルに無いファイルを開く先のリポジトリ。`ref` は枝、タグ、commit のどれか。 */
export type SourceRepository = { url: string; ref: string };

/** GitHub Actions が渡す環境変数のうち、使うもの。 */
type Environment = {
  GITHUB_SERVER_URL?: string | undefined;
  GITHUB_REPOSITORY?: string | undefined;
  GITHUB_SHA?: string | undefined;
};

/**
 * 元のファイルを開く先のリポジトリを決める。
 *
 * @remarks
 * GitHub Actions の値が揃っていればそれを使い、無ければ `origin` の既定の枝を指す。`https` でない
 * サーバーは、ビューアーが受け取らないので省く。
 *
 * @param environment - 環境変数
 * @param readOriginSlug - `origin` の `<所有者>/<名前>` を読む関数。読めなければ `null` を返す
 * @returns 開く先。決まらなければ `undefined`
 */
export function sourceRepositoryOf(
  { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: slug, GITHUB_SHA: sha }: Environment,
  readOriginSlug: () => string | null,
): SourceRepository | undefined {
  if (server && slug && sha) {
    return server.startsWith("https://") ? { url: `${server}/${slug}`, ref: sha } : undefined;
  }

  const origin = readOriginSlug();

  return origin === null ? undefined : { url: `https://github.com/${origin}`, ref: "HEAD" };
}
