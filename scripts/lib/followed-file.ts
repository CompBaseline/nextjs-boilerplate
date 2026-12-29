// リンクをたどった先を決め、リポジトリの中にあることを確かめる。
//
// 固定の対象は、リンクで置かれていても中身が使われる。たどれないリンクや外を指すリンクを「対象なし」に
// 寄せると、検査から外れたまま緑になる。
import fs from "node:fs";

import { isOutsideRoot } from "./path-containment.js";

/** リンクをたどった先。 */
export type FollowedPlace = {
  /** たどり終えた絶対パス。読み書きには、確かめる前のパスでなくこちらを使う。 */
  readonly path: string;
  readonly isFile: boolean;
  readonly isDirectory: boolean;
};

/**
 * リンクをたどり、リポジトリの中にある行き先を返す。
 *
 * @remarks
 * 行き先は OS に決めさせます。`fs.realpathSync` は `..` をリンクより先に畳むことがあり、読み書きが
 * 実際に届くファイルと違う場所を返しうるためです。
 *
 * @param root - リポジトリのルート
 * @param place - 調べるパス
 * @returns 行き先。パスに何も置かれていなければ `undefined`
 * @throws リンクをたどれないか、行き先がリポジトリの外にあるとき
 */
export function followInside(root: string, place: string): FollowedPlace | undefined {
  if (fs.lstatSync(place, { throwIfNoEntry: false }) === undefined) return undefined;

  const target = realPathOf(place);
  if (isOutsideRoot(fs.realpathSync.native(root), target)) {
    throw new Error(
      `${place}: リンクの先がリポジトリの外にあります。リポジトリの中に置いてください`,
    );
  }

  const stats = fs.statSync(target);

  return { path: target, isFile: stats.isFile(), isDirectory: stats.isDirectory() };
}

/**
 * OS がたどる行き先を返す。
 *
 * @param place - たどるパス
 * @returns 行き先の絶対パス
 * @throws リンクが切れているか、輪になっているなど、行き先を決められないとき
 */
function realPathOf(place: string): string {
  try {
    return fs.realpathSync.native(place);
  } catch (e) {
    throw new Error(`${place}: リンクの先をたどれません。リンクを直すか、外してください`, {
      cause: e,
    });
  }
}
