// Actions の参照を固定する対象の列挙。actions-pin と images-pin は同じファイルを見なければならない。
import path from "node:path";

import { COMPOSITE_ACTION_DIR, isActionDefinitionName } from "./composite-action-files.js";
import { ContainedPath } from "./contained-path.js";
import { WORKFLOW_DIR } from "./workflow-files.js";

/** workflow 定義の名前の末尾。名前がこれだけのファイルも含める。 */
const WORKFLOW_SUFFIXES = [".yml", ".yaml"];

/**
 * workflow 定義と、リポジトリ内 composite action の定義を集める。
 *
 * @remarks
 * この 2 つのディレクトリの中に置かれたリンクは、対象から外さずに止めます。外すと、固定していない
 * 参照があっても検査が緑になります。
 *
 * @param root - リポジトリのルート
 * @returns 定義ファイル
 * @throws 中にリンクがあるか、ディレクトリがリポジトリの外を指すとき
 */
export function actionDefinitions(root: string): ContainedPath[] {
  const workflowDir = path.join(root, WORKFLOW_DIR);
  const workflows = filesUnder(descend(root, WORKFLOW_DIR)).filter(
    ({ place }) =>
      path.dirname(place) === workflowDir &&
      WORKFLOW_SUFFIXES.some((suffix) => place.endsWith(suffix)),
  );
  const actions = filesUnder(descend(root, COMPOSITE_ACTION_DIR)).filter(({ place }) =>
    isActionDefinitionName(path.basename(place)),
  );

  return [...workflows, ...actions];
}

/**
 * リポジトリのルートから 1 段ずつ確かめながら降りる。
 *
 * @param root - リポジトリのルート
 * @param relative - 降りる先。`/` 区切り
 * @returns 降りた先
 * @throws 途中のどこかが、リポジトリの外を指すとき
 */
function descend(root: string, relative: string): ContainedPath {
  return relative
    .split("/")
    .reduce((dir, name) => dir.child(name), ContainedPath.follow(root, root));
}

/**
 * ディレクトリ以下のファイルを、入れ子を含めて並べる。
 *
 * @param dir - ディレクトリ
 * @returns ファイル
 * @throws リンクが置かれているとき
 */
function filesUnder(dir: ContainedPath): ContainedPath[] {
  return dir.names().flatMap((name) => {
    const child = dir.child(name);
    if (child.isLink) {
      throw new Error(
        `${child.place}: ここにはリンクを置けません。ファイルをこの場所に置いてください`,
      );
    }
    if (child.kind === "directory") return filesUnder(child);

    return child.kind === "file" ? [child] : [];
  });
}
