// リポジトリ参照とプロジェクト名の書き換え。走査とファイル入出力は index.ts が持ち、
// ここは「本文を渡すと書き換えた本文が返る」判定だけを持つ。

import { OWNER_PATTERN } from "../lib/validators.js";

/** 書き換えの結果。`occurrences` は書き換えた箇所の数。 */
export type ReferenceReplacement = {
  content: string;
  occurrences: number;
};

// 名前の途中で切らないための境界。`.git` や `.md` のような拡張子は境界として扱う
const NAME_TAIL_BOUNDARY = "(?![A-Za-z0-9_-])";
const NAME_HEAD_BOUNDARY = "(?<![A-Za-z0-9._-])";

/**
 * リポジトリ参照とプロジェクト名を、テンプレートから作った側のものへ書き換える。
 *
 * @remarks
 * スラッグと単独の名前を、元の本文の上で 1 度に決めます。2 度に分けると、差し込んだ値の中の名前に
 * もう一度当たります（`app` を `app/shop` へ替えるときの owner）。
 *
 * @param content - 対象ファイルの本文
 * @param currentName - 現在のプロジェクト名（`package.json` の `name`）
 * @param repository - `<owner>/<repo>` 形式の書き換え先
 * @returns 書き換えた本文と箇所の数
 * @throws `repository` が `/` を含まないとき
 */
export function applyRepositoryReference(
  content: string,
  currentName: string,
  repository: string,
): ReferenceReplacement {
  const [, newName] = repository.split("/");
  if (newName === undefined) {
    throw new Error(
      `所有者とリポジトリ名を "/" で繋いだ形ではありません: ${JSON.stringify(repository)}`,
    );
  }
  const pattern = new RegExp(
    `${NAME_HEAD_BOUNDARY}(${OWNER_PATTERN}/)?${RegExp.escape(currentName)}${NAME_TAIL_BOUNDARY}`,
    "g",
  );
  let occurrences = 0;
  const replaced = content.replace(pattern, (_, owner: string | undefined) => {
    occurrences += 1;

    return owner === undefined ? newName : repository;
  });

  return { content: replaced, occurrences };
}
