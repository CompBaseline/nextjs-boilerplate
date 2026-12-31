/**
 * `git ls-remote` の出力から、名前が完全に一致する ref の SHA を読む。
 *
 * @remarks
 * `git ls-remote` は、渡した名前を ref の末尾とも照らします。`refs/heads/x` を渡すと、
 * `refs/heads/feature/refs/heads/x` も返ります。先頭の行を採ると、別のブランチを読みます。
 *
 * @param output - `git ls-remote` の出力
 * @param ref - 読む ref の完全な名前（`refs/heads/...`）
 * @returns SHA。その ref が無ければ null
 */
export function remoteRefSha(output: string, ref: string): string | null {
  for (const line of output.split("\n")) {
    const [sha, name] = line.split("\t");

    if (sha !== undefined && name === ref) {
      return sha;
    }
  }

  return null;
}
