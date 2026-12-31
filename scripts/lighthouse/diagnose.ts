#!/usr/bin/env node
// 直前の計測が残した LHR から、値の理由を引いて出す（make lighthouse-report）。
//
// 予算が落ちたとき、判定は「どの指標が超えたか」までしか言わない。LHR を直接読んで、動いた
// 要素と実行を占めた script を出す。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { formatDiagnosis, readDiagnosis, runFilesOf } from "./diagnosis";
import { shardIndexOf } from "./shard";

const OUTPUT_DIR = "tmp/lighthouse";

// 1 画面につき試行の数だけ LHR が残る。同じ話を試行ぶん繰り返さないよう、描画の時刻のほかは、
// 先頭だけを読む。
const FIRST_RUN = /^(.+)-1\.json$/;

const names = readdirSync(OUTPUT_DIR).filter((name) => shardIndexOf(name) === undefined);
const files = names.filter((name) => FIRST_RUN.test(name));

/**
 * 結果のファイルを読む。
 *
 * @param name - 出力先の中でのファイル名
 * @returns 読み取った JSON
 */
function read(name: string) {
  return JSON.parse(readFileSync(join(OUTPUT_DIR, name), "utf8"));
}

/**
 * 結果のファイルを読む。途中で切れた試行があっても、ほかの試行は出せるようにする。
 *
 * @param name - 出力先の中でのファイル名
 * @returns 読み取った JSON。読めなければ `null`
 */
function readOrNull(name: string): unknown {
  try {
    return read(name);
  } catch {
    return null;
  }
}

if (files.length === 0) {
  process.stderr.write(
    `❌ ${OUTPUT_DIR} に結果がありません。make lighthouse を実行してください。\n`,
  );
  process.exitCode = 1;
} else {
  const reports = files.toSorted().map((name) => {
    const screen = FIRST_RUN.exec(name)?.[1] ?? name;

    return formatDiagnosis(
      readDiagnosis(screen, read(name), runFilesOf(names, screen).map(readOrNull)),
    );
  });

  process.stdout.write(`${reports.join("\n\n")}\n`);
}
