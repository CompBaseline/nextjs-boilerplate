#!/usr/bin/env node

// `ci.yaml` の `static` が走らせた検査の結論を照合する入口。
//
//   static-checks    環境変数 STEPS（`toJSON(steps)`）を読み、結論の表を job summary へ書き、
//                    PR のコメントの本文を LOGS の report.md へ書く
//
// 判定は outcomes.ts、本文は report.ts が持つ。
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { errorMessage } from "../lib/error-message.js";
import { findBroken, formatSummary, readOutcomes } from "./outcomes.js";
import { formatReport } from "./report.js";

/** 結論を照合し、落ちた検査か結論の無い検査があれば終了コード 1 で終える。 */
function main(): void {
  const results = readOutcomes(process.env["STEPS"] ?? "");
  const summary = formatSummary(results);

  console.log(summary);
  const target = process.env["GITHUB_STEP_SUMMARY"];
  if (target !== undefined) appendFileSync(target, summary);

  const logs = process.env["LOGS"];
  if (logs === undefined) throw new Error("LOGS がありません");
  const readLog = (id: string): string => {
    const path = join(logs, `${id}.log`);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  writeFileSync(join(logs, "report.md"), formatReport(results, readLog));

  const broken = findBroken(results);
  if (broken.length > 0) {
    console.error(`❌ 通っていない検査: ${broken.map(({ id }) => id).join("、")}`);
    process.exit(1);
  }
}

try {
  main();
} catch (error) {
  console.error(`❌ 検査の結論を照合できません: ${errorMessage(error)}`);
  process.exit(2);
}
