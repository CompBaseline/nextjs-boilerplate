// 資格情報を要するスキャナを撤去する入口。製品ごとに、ファイル・宛先の宣言・action の pin を
// 始末し、1 製品 1 コミットで記録する。
//
// **撤去は選択であって剥がしではない。**CodeQL はライセンス（public は無料・private は GitHub
// Advanced Security）、SonarQube Cloud はベンダーのトークン、Dependency Review は Dependency
// graph の有効化を要する —— どれも設定の判断であってコードの判断ではないので、既定は配ることに
// あり、外すかどうかはこのリポジトリを持つ側が決める（[README](../../README.md)）。
//
// 3 つとも、必要なものが無ければ自分を飛ばして緑を返す。**未設定は検査の結果ではなくセットアップ
// の未了である**ため、決めるまでの間に壊れるものは無い。

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { applyEgress, runEgress, workflowNames } from "../../egress/apply-check.js";
import { readDeclaration } from "../../egress/declaration.js";
import { stopReasons } from "../../egress/failures.js";
import { dropOrphanedPins } from "../lib/actions-pin.js";
import { dropOrphanedDeclarations } from "../lib/egress-declaration.js";
import {
  listFilesRecursive,
  readUtf8File,
  removeTarget,
  toRelativePath,
  updateFile,
} from "../lib/file-utils.js";
import { exitWithUsage, parseCommonFlags, ROOT_DIR } from "../lib/runtime.js";
import { SCANNER_DOMAINS, type ScannerDomain } from "./scanner-manifest.js";
import {
  applyDeclarations,
  declaredFiles,
  findMentions,
  isPinReferenced,
  isPresent,
  type Mention,
} from "./scanner-removal.js";

const ACTIONS_PIN_LOCK_FILE = ".github/actions-pin.toml";
const EGRESS_DECLARATION_FILE = ".github/egress.yaml";
const WORKFLOWS_DIR = ".github/workflows";

/** 使い方を標準出力へ出す。 */
function printUsage(): void {
  console.log(
    [
      "使い方: pnpm exec tsx scripts/setup/remove-licensed-scanners [--dry-run]",
      "",
      "  資格情報を要するスキャナを 3 つまとめて撤去する。撤去済みの製品には手を付けない。",
      `  対象: ${SCANNER_DOMAINS.map((domain) => domain.key).join(" / ")}`,
      "",
      "  --dry-run  実際には書き換えず、対象だけを表示する",
      "",
      "  製品ごとに別のコミットへ分ける。1 つだけ残したくなったらそのコミットを git revert する。",
    ].join("\n"),
  );
}

/**
 * 撤去後も残る workflow の、撤去後の本文を作る。pin の参照を数えるために使う。
 *
 * @param domain - 撤去する製品の宣言
 * @returns 残る workflow の本文
 * @throws 宣言した本文が現物に無いとき
 */
function survivingWorkflowContents(domain: ScannerDomain): string[] {
  return listFilesRecursive(path.join(ROOT_DIR, WORKFLOWS_DIR))
    .map((filePath) => toRelativePath(filePath).split(path.sep).join("/"))
    .filter((relativePath) => !domain.paths.includes(relativePath))
    .map((relativePath) =>
      applyDeclarations(
        domain,
        relativePath,
        fs.readFileSync(path.join(ROOT_DIR, relativePath), "utf8"),
      ),
    );
}

/**
 * 1 製品分を撤去する。ファイル・孤児になる pin・宛先の宣言・宣言した文書の記述を始末する。
 *
 * @param domain - 撤去する製品の宣言
 * @param dryRun - 真なら書き換えない
 * @returns 宛先の宣言に合わせて書き直した workflow のリポジトリ相対パス
 * @throws 宣言した文書の記述が現物に無いとき
 */
function removeDomain(domain: ScannerDomain, dryRun: boolean): readonly string[] {
  const surviving = survivingWorkflowContents(domain);
  const removed: string[] = [];

  for (const target of domain.paths) {
    const result = removeTarget(target, dryRun);
    if (result !== null) removed.push(result);
  }

  const orphaned = domain.pinActions.filter((action) => !isPinReferenced(action, surviving));

  if (orphaned.length > 0) {
    updateFile(ACTIONS_PIN_LOCK_FILE, (content) => dropOrphanedPins(content, orphaned), dryRun);
  }

  updateFile(
    EGRESS_DECLARATION_FILE,
    (content) => dropOrphanedDeclarations(content, domain.egressWorkflows),
    dryRun,
  );

  console.log(`[${domain.label}]`);
  for (const target of removed) console.log(`- 削除 ${target}`);
  for (const action of orphaned) console.log(`- pin 除去 ${action}`);
  for (const name of domain.egressWorkflows) console.log(`- 宛先の宣言を除去 ${name}`);
  if (domain.pinActions.length > orphaned.length) {
    const kept = domain.pinActions.filter((action) => !orphaned.includes(action));
    console.log(`- pin は残す（他の workflow が参照している）: ${kept.join(" / ")}`);
  }

  for (const file of declaredFiles(domain)) {
    updateFile(file, (content) => applyDeclarations(domain, file, content), dryRun);
  }

  const repinned = dryRun ? [] : repinEgress();

  for (const file of repinned) console.log(`- 宛先を絞り直し ${file}`);

  const edited = domain.docBlocks.length + domain.docFragments.length + domain.docSections.length;

  if (edited > 0) console.log(`- 記述を書き換え ${edited} 箇所`);

  return repinned;
}

/**
 * 宛先の宣言を、残った workflow へ反映する。
 *
 * @remarks
 * 止める理由があれば、その文を出して何も書きません。撤去は続けます。
 *
 * @returns 書き直した workflow のリポジトリ相対パス
 */
function repinEgress(): readonly string[] {
  const declaration = readDeclaration(path.join(ROOT_DIR, EGRESS_DECLARATION_FILE));

  const report = runEgress(ROOT_DIR, declaration);
  const stops = stopReasons(declaration, workflowNames(ROOT_DIR), report);

  for (const message of stops) console.error(message);

  return stops.length > 0 ? [] : applyEgress(ROOT_DIR, report.changes);
}

/**
 * 撤去した製品の名前が残っている行を拾う。
 *
 * @remarks
 * **全製品を終えてから 1 度だけ走らせます。**製品ごとに拾うと、後続の製品が文書を書き換えた時点で
 * 行番号がずれ、報告が指す先に何も無くなります。
 *
 * @param domains - 撤去した製品の宣言
 * @returns 製品名が残っている行
 */
function residualMentions(domains: readonly ScannerDomain[]): readonly Mention[] {
  const files = new Set(domains.flatMap((domain) => domain.docMentions));

  return [...files].flatMap((file) => {
    const absolute = path.join(ROOT_DIR, file);

    if (!fs.existsSync(absolute)) return [];

    const content = fs.readFileSync(absolute, "utf8");

    return domains.flatMap((domain) => findMentions(file, content, domain.mentionPatterns));
  });
}

/**
 * 1 製品分の撤去を 1 つのコミットに記録する。
 *
 * @param domain - 撤去した製品の宣言
 * @param repinned - 宛先の宣言に合わせて書き直した workflow のリポジトリ相対パス
 * @throws git の操作に失敗したとき
 */
function commit(domain: ScannerDomain, repinned: readonly string[]): void {
  execFileSync(
    "git",
    [
      "add",
      "--",
      ...domain.paths,
      ACTIONS_PIN_LOCK_FILE,
      EGRESS_DECLARATION_FILE,
      ...declaredFiles(domain),
      ...repinned,
    ],
    { cwd: ROOT_DIR },
  );
  execFileSync("git", ["commit", "-m", domain.commitSubject], { cwd: ROOT_DIR });
}

/**
 * 残った言及を、行ごとに 1 度だけ表示する。
 *
 * @param mentions - 残った言及
 */
function reportMentions(mentions: readonly Mention[]): void {
  if (mentions.length === 0) return;

  console.log("");
  console.log("宣言で拾い切れていない言及が、次の行に残っています:");
  for (const at of new Set(mentions.map(({ file, line }) => `${file}:${line}`))) {
    console.log(`- ${at}`);
  }
}

/**
 * 撤去済みでない製品を順に撤去し、残った言及を報告する。
 *
 * @param dryRun - 真なら書き換えもコミットもしない
 * @throws 撤去やコミットに失敗したとき
 */
function run(dryRun: boolean): void {
  const removed: ScannerDomain[] = [];

  for (const domain of SCANNER_DOMAINS) {
    const marker = path.join(ROOT_DIR, domain.presenceMarker);

    if (!isPresent(domain, fs.existsSync(marker) ? readUtf8File(marker) : null)) {
      console.log(`[${domain.label}] 撤去済みのため何もしない`);
      continue;
    }

    const repinned = removeDomain(domain, dryRun);
    removed.push(domain);
    if (!dryRun) commit(domain, repinned);
  }

  if (removed.length === 0) {
    console.log("撤去する製品がありません。");
    return;
  }

  if (dryRun) console.log("\n--dry-run のため何も書き換えていません。");
  else reportMentions(residualMentions(removed));
}

const options = parseCommonFlags(process.argv.slice(2));

if (options.help) {
  printUsage();
  process.exit(0);
}

try {
  run(options.dryRun);
} catch (error) {
  exitWithUsage(error instanceof Error ? error : new Error(String(error)), printUsage);
}
