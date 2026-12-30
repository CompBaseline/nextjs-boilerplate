// 書き換えの対象にするファイルの判定。降りないディレクトリは走査の側（index.ts）が決める。

import path from "node:path";
import { SONAR_PROPERTIES_FILE } from "./sonar.js";

const TARGET_EXTENSIONS = new Set([
  ".md",
  ".json",
  ".jsonc",
  ".ts",
  ".tsx",
  ".js",
  ".mjs",
  ".cjs",
  ".yaml",
  ".yml",
  ".toml",
  ".mk",
]);
const TARGET_FILE_NAMES = new Set(["Makefile"]);
const EXCLUDED_FILE_NAMES = new Set(["pnpm-lock.yaml"]);
// リリースノートは、テンプレートの過去の版の記録である。当時の URL や PR の番号は、新しい名前では何も指さない。
const EXCLUDED_PATH_PREFIXES = [
  path.join("scripts", "setup") + path.sep,
  path.join(".github", "release") + path.sep,
];

/**
 * 書き換えの対象にするファイルか。
 *
 * @param relativePath - リポジトリルート相対のパス
 * @returns 対象なら true
 */
export function isTargetFile(relativePath: string): boolean {
  const fileName = path.basename(relativePath);

  if (EXCLUDED_PATH_PREFIXES.some((prefix) => relativePath.startsWith(prefix))) {
    return false;
  }

  if (EXCLUDED_FILE_NAMES.has(fileName)) {
    return false;
  }

  return (
    relativePath === SONAR_PROPERTIES_FILE ||
    TARGET_FILE_NAMES.has(fileName) ||
    TARGET_EXTENSIONS.has(path.extname(fileName))
  );
}
