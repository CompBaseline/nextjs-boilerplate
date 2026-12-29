// ロックファイル（image:tag → digest の SSOT）の読み書き。文法だけを与え、読み書きの実体は
// [pin-lockfile](../lib/pin-lockfile.ts) が持つ（Actions の SHA 側と同じ性質を守るため）。
import type { ContainedPath } from "../lib/contained-path";
import {
  type LockFormat,
  readLock as read,
  readLockOrEmpty as readOrEmpty,
  writeLock as write,
} from "../lib/pin-lockfile";

export const LOCK_FILE = "docker/images-pin.toml";

const FORMAT: LockFormat = {
  entryLabel: '"<image>:<tag>" = "sha256:<64hex>"',
  value: /^sha256:[0-9a-f]{64}$/,
  valueLabel: "digest が sha256 の 64 桁 16 進",
  header: [
    "# container image の pin 対象 digest（SSOT）。",
    "# make images-pin-resolve で解決し、make images-pin-apply で compose / Dockerfile へ反映する。",
  ],
};

/**
 * ロックファイルを読む。
 *
 * @param file - ロックファイル
 * @returns 参照キーから digest への対応
 * @throws 読めない、または文法に合わないとき
 */
export function readLock(file: ContainedPath): Map<string, string> {
  return read(file, FORMAT);
}

/**
 * ロックファイルを読む。無ければ空として扱う。
 *
 * @param file - ロックファイル
 * @returns 参照キーから digest への対応
 */
export function readLockOrEmpty(file: ContainedPath): Map<string, string> {
  return readOrEmpty(file, FORMAT);
}

/**
 * ロックファイルを書き出す。
 *
 * @param file - ロックファイル
 * @param lock - 参照キーから digest への対応
 */
export function writeLock(file: ContainedPath, lock: Map<string, string>): void {
  write(file, lock, FORMAT);
}
