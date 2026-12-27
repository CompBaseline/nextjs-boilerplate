/** GitHub のリポジトリの URL。ホスト名の全体が一致するものだけを受ける。 */
const GITHUB_URL = /^(?:[a-z+]+:\/\/)?(?:[^/@]+@)?github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/;

/**
 * `.gitmodules` から、基準画像のリポジトリを読む。
 *
 * @remarks
 * サブモジュールが 1 つであることを前提に、最初の `url` を使う。
 *
 * @param gitmodules - `.gitmodules` の中身
 * @returns `owner/repo`。GitHub のリポジトリとして読めなければ undefined
 */
export function imagesRepository(gitmodules: string): string | undefined {
  const url = gitmodules
    .split("\n")
    .map((line) => /^[ \t]*url[ \t]*=(.*)$/.exec(line)?.[1]?.trim())
    .find((candidate) => candidate !== undefined && candidate !== "");

  return url === undefined ? undefined : GITHUB_URL.exec(url)?.[1];
}
