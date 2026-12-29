// Actions の参照を固定する対象の列挙。actions-pin と images-pin は同じファイルを見なければならない。
import path from "node:path";

import { COMPOSITE_ACTION_DIR, isActionDefinitionName } from "./composite-action-files.js";
import { ContainedPath } from "./contained-path.js";
import { isWorkflowName, WORKFLOW_DIR } from "./workflow-files.js";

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
  const workflows = childrenOf(ContainedPath.follow(root, path.join(root, WORKFLOW_DIR))).filter(
    ({ kind, place }) => kind === "file" && isWorkflowName(path.basename(place)),
  );
  const actions = compositeActions(
    ContainedPath.follow(root, path.join(root, COMPOSITE_ACTION_DIR)),
  );

  return [...workflows, ...actions];
}

/**
 * ディレクトリ以下の composite action の定義を集める。
 *
 * @param dir - 走査を始めるディレクトリ
 * @returns 定義ファイル
 * @throws 中にリンクがあるとき
 */
function compositeActions(dir: ContainedPath): ContainedPath[] {
  return childrenOf(dir).flatMap((child) => {
    if (child.kind === "directory") return compositeActions(child);

    const isDefinition =
      child.kind === "file" && isActionDefinitionName(path.basename(child.place));

    return isDefinition ? [child] : [];
  });
}

/**
 * ディレクトリの直下を並べる。
 *
 * @param dir - ディレクトリ
 * @returns 直下に置かれているもの
 * @throws リンクが置かれているとき
 */
function childrenOf(dir: ContainedPath): ContainedPath[] {
  const children = dir.names().map((name) => dir.child(name));
  const link = children.find(({ isLink }) => isLink);
  if (link !== undefined) {
    throw new Error(
      `${link.place}: ここにはリンクを置けません。ファイルをこの場所に置いてください`,
    );
  }

  return children;
}
