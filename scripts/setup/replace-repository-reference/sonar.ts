// SonarQube Cloud の解析設定が持つ、リポジトリの識別子の書き換え。
//
// 汎用の置換に通さない。`projectKey` は owner と名前を `_` で繋ぐので当たらず、名前が短いと、抑止に
// 書いたパスの一部まで替わる。

import type { ReferenceReplacement } from "./reference.js";

/** 解析設定のリポジトリルート相対パス。 */
export const SONAR_PROPERTIES_FILE = "sonar-project.properties";

/**
 * 解析設定の 3 つの識別子を、テンプレートから作った側のものへ書き換える。
 *
 * @remarks
 * 書き換えないまま解析すると、結果がテンプレートの側のプロジェクトへ送られます。
 *
 * @param content - 解析設定の本文
 * @param repository - `<owner>/<repo>` 形式の書き換え先
 * @returns 書き換えた本文と、値が変わった行の数
 * @throws `repository` が `/` を含まないとき
 */
export function applySonarIdentifiers(content: string, repository: string): ReferenceReplacement {
  const [owner, name] = repository.split("/");
  if (owner === undefined || name === undefined) {
    throw new Error(
      `所有者とリポジトリ名を "/" で繋いだ形ではありません: ${JSON.stringify(repository)}`,
    );
  }
  const values = new Map([
    ["sonar.projectKey", `${owner}_${name}`],
    ["sonar.organization", owner.toLowerCase()],
    ["sonar.projectName", name],
  ]);
  let occurrences = 0;
  const lines = content.split("\n").map((line) => {
    const key = line.slice(0, line.indexOf("="));
    const value = values.get(key);
    if (value === undefined || line === `${key}=${value}`) return line;
    occurrences += 1;

    return `${key}=${value}`;
  });

  return { content: lines.join("\n"), occurrences };
}
