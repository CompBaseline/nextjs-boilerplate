// 書き換えを 1 つのコミットに記録する。失敗したら、書き換える前へ戻す。

import { execFileSync } from "node:child_process";
import { errorMessage } from "../../lib/error-message.js";

/** 単一引用符で囲んだ値の中に、単一引用符を 1 つ置く綴り。 */
const ESCAPED_QUOTE = String.raw`'\''`;

/**
 * シェルへ 1 つの引数として渡せる形に引用する。
 *
 * @param value - 引用する値
 * @returns 単一引用符で囲んだ値
 */
function quote(value: string): string {
  return `'${value.replaceAll("'", ESCAPED_QUOTE)}'`;
}

/**
 * 書き換えて commit する。どこで失敗しても、対象のパスを書き換える前へ戻してから投げる。
 *
 * @remarks
 * 呼び出し側は、対象のパスに未コミットの変更が無いことを先に確かめます。戻す先は `HEAD` なので、
 * 変更が在れば一緒に消えます。
 *
 * @param root - リポジトリの根の絶対パス
 * @param paths - 書き換えうるパス。git が追っていないものは飛ばす
 * @param subject - コミットの件名
 * @param change - 書き換えの本体
 * @throws 書き換えかコミットに失敗したとき。元へ戻せたかどうかを文言に含める
 */
export function commitOrRestore(
  root: string,
  paths: readonly string[],
  subject: string,
  change: () => void,
): void {
  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const tracked = paths.filter((target) => git("ls-files", "--", target) !== "");

  try {
    change();
    git("add", "--", ...tracked);
    git("commit", "-m", subject);
  } catch (error) {
    try {
      git("restore", "--staged", "--worktree", "--", ...tracked);
    } catch (restoreError) {
      throw new Error(
        [
          errorMessage(error),
          `書き換えを元へ戻せませんでした: ${errorMessage(restoreError)}`,
          `原因を除いてから、次で戻せます: git -C ${quote(root)} restore --staged --worktree -- ${tracked.map(quote).join(" ")}`,
        ].join("\n"),
        { cause: error },
      );
    }

    throw new Error(`${errorMessage(error)}\n書き換えは元へ戻しました。`, { cause: error });
  }
}
