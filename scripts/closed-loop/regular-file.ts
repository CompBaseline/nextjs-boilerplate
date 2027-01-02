import fs from "node:fs";

/**
 * ふつうのファイルだけを読む。
 *
 * @remarks
 * 書き手を待つ種類のファイルが置かれていても、待たずに失敗します。
 *
 * @param file - 読むファイルのパス
 * @param maximumBytes - 指定時に許すファイルの最大バイト数。この場合はシンボリックリンクも拒む
 * @returns ファイルの内容
 * @throws 開けないか、ふつうのファイルでないか、指定した上限を超えるとき
 */
export function readRegularFile(file: string, maximumBytes?: number): string {
  const flags = fs.constants.O_RDONLY | fs.constants.O_NONBLOCK;
  const fd = fs.openSync(
    file,
    maximumBytes === undefined ? flags : flags | fs.constants.O_NOFOLLOW,
  );

  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new TypeError("ふつうのファイルではない");
    if (maximumBytes !== undefined && stat.size > maximumBytes) {
      throw new RangeError("ファイルが大きすぎる");
    }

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
