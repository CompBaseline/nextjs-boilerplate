// リンクをたどった先が、リポジトリの中のファイルかを確かめる。
//
// 固定の対象は、リンクで置かれていても中身が使われる。たどれないリンクや外を指すリンクを「対象なし」に
// 寄せると、検査から外れたまま緑になる。
import fs from "node:fs";

import { isOutsideRoot } from "./path-containment.js";

/**
 * リンクをたどった先の種類を返す。
 *
 * @param place - 調べるパス
 * @returns たどった先の種類。パスに何も置かれていなければ `undefined`
 * @throws リンクが切れているか、輪になっているとき
 */
export function followedStats(place: string): fs.Stats | undefined {
  if (fs.lstatSync(place, { throwIfNoEntry: false }) === undefined) return undefined;

  try {
    return fs.statSync(place);
  } catch (e) {
    throw new Error(`${place}: リンクの先をたどれません。リンクを直すか、外してください`, {
      cause: e,
    });
  }
}

/**
 * リンクをたどった先が、リポジトリの中のファイルか。
 *
 * @param root - リポジトリのルート
 * @param place - 調べるパス
 * @returns 中のファイルなら真。何も置かれていないか、ファイルでなければ偽
 * @throws リンクの先をたどれないか、たどった先のファイルがリポジトリの外にあるとき
 */
export function isFileInside(root: string, place: string): boolean {
  if (followedStats(place)?.isFile() !== true) return false;

  if (isOutsideRoot(fs.realpathSync(root), fs.realpathSync(place))) {
    throw new Error(
      `${place}: リンクの先がリポジトリの外にあります。ファイルをリポジトリの中に置いてください`,
    );
  }

  return true;
}
