// 依存監査のゲート。
//
// 使い方: `tsx scripts/audit-gate`
//
// 修正版のある high / critical が 1 件でもあれば exit 1。`osv-scanner.toml` で期限内に抑止したものは除く。
// 監査できなかったら exit 2。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { errorMessage } from "../lib/error-message";
import { type Advisory, isBlocking, parseAudit } from "./advisories";
import { renderReport } from "./report";
import { parseSuppressions } from "./suppressions";

/** 監査が成り立たなかったときの終了コード。違反（1）と分ける。 */
const BROKEN = 2;

/** 抑止の置き場。リポジトリの根から見た位置。 */
const OSV_CONFIG = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
  "osv-scanner.toml",
);

/**
 * `pnpm audit --json` を回して標準出力を取る。
 *
 * @remarks
 * 検出があると pnpm は非ゼロで終わるため、例外から stdout を拾い直します。監査に失敗したときも
 * 同じ経路を通るので、失敗かどうかは中身を読む側（`advisories.ts`）が決めます。
 *
 * @returns `pnpm audit --json` の標準出力
 * @throws pnpm を走らせられず、標準出力も取れないとき
 */
function runAudit(): string {
  try {
    return execFileSync("pnpm", ["audit", "--json"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if (error instanceof Error && "stdout" in error && typeof error.stdout === "string") {
      return error.stdout;
    }

    throw error;
  }
}

/**
 * 監査を回して検出を取る。
 *
 * @returns 検出。監査が成り立たなければ、理由を出して `undefined`
 */
function readAdvisories(): Advisory[] | undefined {
  try {
    return parseAudit(runAudit());
  } catch (error) {
    console.error(`❌ 依存の監査が成り立ちませんでした: ${errorMessage(error)}`);

    return undefined;
  }
}

/** 監査を回して本文を出し、止めるものがあれば終了コード 1、監査できなければ 2 にする。 */
function main(): void {
  const advisories = readAdvisories();

  if (advisories === undefined) {
    process.exitCode = BROKEN;

    return;
  }

  const suppressed = parseSuppressions(fs.readFileSync(OSV_CONFIG, "utf8"), new Date());
  const blocking = advisories.filter((advisory) => isBlocking(advisory, suppressed));

  console.log(renderReport(advisories, suppressed));

  if (blocking.length > 0) {
    console.error(`\n❌ 修正版のある high / critical が ${blocking.length} 件あります。`);
    process.exitCode = 1;

    return;
  }

  console.log("\n✅ 修正版のある high / critical はありません。");
}

main();
