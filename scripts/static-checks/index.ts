#!/usr/bin/env node

// `ci.yaml` の `static` が走らせた検査の結論を照合する入口。
//
//   static-checks    環境変数 STEPS（`toJSON(steps)`）を読み、結論の表を job summary へ書く
//
// 判定は outcomes.ts が持つ。
import { appendFileSync } from "node:fs";

import { errorMessage } from "../lib/error-message.js";
import { findBroken, formatSummary, readOutcomes } from "./outcomes.js";

/** 結論を照合し、落ちた検査か結論の無い検査があれば終了コード 1 で終える。 */
function main(): void {
  const results = readOutcomes(process.env["STEPS"] ?? "");
  const summary = formatSummary(results);

  console.log(summary);
  const target = process.env["GITHUB_STEP_SUMMARY"];
  if (target !== undefined) appendFileSync(target, summary);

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
