#!/usr/bin/env node

// 実装タスクの issue が必須項目を持っているかを見る入口。判定は required-fields.ts が持つ。
//
//   pnpm exec tsx scripts/issue-field-lint            開いている実装タスクを見る
//   pnpm exec tsx scripts/issue-field-lint --all      閉じたものも含めて見る
//
// 欠けがあれば 1、一覧を最後まで読めなければ 2 で終わる。
import { execFileSync } from "node:child_process";

import { errorMessage } from "../lib/error-message.js";
import { parseIssuePages } from "./issue-pages.js";
import { type IssueBody, isImplementationTask, missingRequiredFields } from "./required-fields.js";

/**
 * issue を gh で最後のページまで引く。
 *
 * @param requested - 引く issue の状態（`open` / `all`）
 * @returns 検査する issue
 * @throws `gh` が途中のページで失敗したとき。応答が一覧の形をしていないとき
 */
function listIssues(requested: string): readonly IssueBody[] {
  return parseIssuePages(
    execFileSync(
      "gh",
      [
        "api",
        `repos/{owner}/{repo}/issues?state=${requested}&per_page=100`,
        "--paginate",
        "--slurp",
      ],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  );
}

/**
 * 一覧を引けなければ、検査が成り立たないことを伝えて 2 で終わる。
 *
 * @param requested - 引く issue の状態（`open` / `all`）
 * @returns 検査する issue
 */
function listIssuesOrExit(requested: string): readonly IssueBody[] {
  try {
    return listIssues(requested);
  } catch (error) {
    console.error(
      `✗ issue-field-lint: issue の一覧を最後まで読めませんでした: ${errorMessage(error)}`,
    );
    process.exit(2);
  }
}

const issues = listIssuesOrExit(process.argv.includes("--all") ? "all" : "open");
const tasks = issues.filter(isImplementationTask);
const missing = missingRequiredFields(tasks);

if (missing.length === 0) {
  console.log(
    `✓ issue-field-lint: issue ${issues.length} 件のうち実装タスク ${tasks.length} 件。必須項目はすべて埋まっています`,
  );
  process.exit(0);
}

console.error(
  `✗ issue-field-lint: issue ${issues.length} 件のうち実装タスク ${tasks.length} 件。${missing.length} 件の欠け\n`,
);
for (const entry of missing) {
  console.error(`  #${entry.number} ${entry.title} —— 「${entry.field}」が無い`);
}
console.error(
  "\nテンプレートの必須項目は Web フォームしか縛りません。--body-file で起票するときは自分で書いてください。",
);
process.exit(1);
