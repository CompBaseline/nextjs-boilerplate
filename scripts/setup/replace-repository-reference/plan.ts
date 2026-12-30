// 1 ファイルぶんの書き換えの組み立て。走査とファイル入出力は index.ts が担い、ここは
// 「本文を渡すと書き換えた本文が返る」判定だけを持つ。

import { applyPortalUrl, stashPortalUrl } from "./portal.js";
import { applyRepositoryReference } from "./reference.js";
import { applySonarIdentifiers, SONAR_PROPERTIES_FILE } from "./sonar.js";

/** 書き換えの結果。`occurrences` は書き換えた箇所の数。 */
export type PlannedReplacement = {
  content: string;
  occurrences: number;
};

/**
 * 前の portal の URL の退避、リポジトリ参照の置換、portal リンクの差し替えを、この順に適用する。
 *
 * @remarks
 * **順序が効きます。** 名前を先に替えると、前の URL を見分けられません。新しい URL を先に
 * 差し込むと、その中の名前が、書き換える相手として読まれます。
 *
 * 解析設定だけは、決まった 3 つの値を替えます（[sonar.ts](sonar.ts)）。
 *
 * @param relativePath - 対象ファイルのリポジトリルート相対パス
 * @param original - 対象ファイルの本文
 * @param currentName - 現在のプロジェクト名（`package.json` の `name`）
 * @param repository - `<owner>/<repo>` 形式の書き換え先
 * @param portalUrl - 差し込む portal の URL（正規化済みであること）
 * @returns 書き換えた結果。本文が変わらないなら `null`
 * @throws マーカーの対応が取れていない場合。
 */
export function planReplacement(
  relativePath: string,
  original: string,
  currentName: string,
  repository: string,
  portalUrl: string,
): PlannedReplacement | null {
  if (relativePath === SONAR_PROPERTIES_FILE) {
    const sonar = applySonarIdentifiers(original, repository);

    return sonar.occurrences === 0 ? null : sonar;
  }

  const reference = applyRepositoryReference(
    stashPortalUrl(original, currentName),
    currentName,
    repository,
  );
  const portal = applyPortalUrl(relativePath, reference.content, portalUrl);

  if (portal.content === original) {
    return null;
  }

  return {
    content: portal.content,
    occurrences: reference.occurrences + portal.changes,
  };
}
