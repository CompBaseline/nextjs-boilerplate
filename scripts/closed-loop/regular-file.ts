import fs from "node:fs";

/**
 * ふつうのファイルだけを読む。
 *
 * @remarks
 * 書き手を待つ種類のファイルが置かれていても、待たずに失敗します。
 *
 * @param file - 読むファイルのパス
 * @returns ファイルの内容
 * @throws 開けないか、ふつうのファイルでないとき
 */
export function readRegularFile(file: string): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);

  try {
    if (!fs.fstatSync(fd).isFile()) throw new TypeError("ふつうのファイルではない");

    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * 何かが置かれているか。
 *
 * @param file - 確かめるパス
 * @returns 指す先の無いリンクも含めて、何かがあれば真
 */
export function hasEntry(file: string): boolean {
  return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}
