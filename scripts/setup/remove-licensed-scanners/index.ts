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
import { errorMessage } from "../../lib/error-message.js";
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
  blockers,
  declaredFiles,
  findMentions,
  hiddenChanges,
  isPinReferenced,
  isPresent,
  leftoverDeclarations,
  type Mention,
  touchedPaths,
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
      "  作業ツリーに未コミットの変更があれば、何も書き換えずに止まる。",
      "  製品ごとに別のコミットへ分ける。1 つだけ残したくなったらそのコミットを git revert する。",
      "  途中で失敗したら、その製品の書き換えだけを元へ戻す。先に終えた製品のコミットは残る。",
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
 * @throws 宣言した文書の記述が現物に無いとき
 */
function removeDomain(domain: ScannerDomain, dryRun: boolean): void {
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
 * git を動かし、標準出力を返す。
 *
 * @param args - git へ渡す引数
 * @returns 標準出力
 * @throws git の操作に失敗したとき
 */
function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT_DIR, encoding: "utf8" });
}

/**
 * リポジトリの中のファイルを読む。
 *
 * @param relativePath - リポジトリ相対のパス
 * @returns 本文。無ければ `null`、ディレクトリなら空文字
 * @throws 在るのに読めないとき
 */
function readRepositoryFile(relativePath: string): string | null {
  const absolute = path.join(ROOT_DIR, relativePath);
  const stat = fs.statSync(absolute, { throwIfNoEntry: false });

  if (stat === undefined) return null;

  return stat.isDirectory() ? "" : fs.readFileSync(absolute, "utf8");
}

/**
 * 宣言した文書を、書き換えられる形で読めるか。
 *
 * @param relativePath - リポジトリ相対のパス
 * @returns 読めれば true
 */
function isReadableText(relativePath: string): boolean {
  try {
    return readUtf8File(path.join(ROOT_DIR, relativePath)) !== null;
  } catch {
    return false;
  }
}

/**
 * まだ撤去していない製品を選ぶ。
 *
 * @returns 撤去する製品の宣言
 * @throws 目印だけが無く、ほかの宣言が残っている製品があるとき
 */
function selectRemaining(): readonly ScannerDomain[] {
  const { workflows, jobs, audit, sudo } = readDeclaration(
    path.join(ROOT_DIR, EGRESS_DECLARATION_FILE),
  );
  const egressKeys = [workflows, jobs, audit, sudo].flatMap((section) => Object.keys(section));

  return SCANNER_DOMAINS.filter((domain) => {
    if (isPresent(domain, readRepositoryFile(domain.presenceMarker))) return true;

    const leftovers = leftoverDeclarations(domain, readRepositoryFile, egressKeys);

    if (leftovers.length > 0) {
      throw new Error(
        `${domain.label}: 目印（${domain.presenceMarker}）はありませんが、次が残っています。撤去の途中の状態です: ${leftovers.join(" / ")}`,
      );
    }

    console.log(`[${domain.label}] 撤去済みのため何もしない`);

    return false;
  });
}

/**
 * 1 製品分の撤去が触りうるパスを、このリポジトリの置き場で並べる。
 *
 * @param domain - 撤去する製品の宣言
 * @returns リポジトリ相対のパス
 */
function touchedByRemoval(domain: ScannerDomain): readonly string[] {
  return touchedPaths(domain, {
    pinLock: ACTIONS_PIN_LOCK_FILE,
    egress: EGRESS_DECLARATION_FILE,
    workflows: WORKFLOWS_DIR,
  });
}

/**
 * 書き換えを始めてよい状態かを確かめる。
 *
 * @param domains - 撤去する製品の宣言
 * @param dryRun - 真なら、未コミットの変更は見ない
 * @throws 未コミットの変更、元へ戻せないファイル、読めない文書のどれかがあるとき
 */
function ensureRemovable(domains: readonly ScannerDomain[], dryRun: boolean): void {
  const targets = [
    ...domains.flatMap((domain) => domain.paths),
    `${WORKFLOWS_DIR}/*.yaml`,
    `${WORKFLOWS_DIR}/*.yml`,
  ];
  const reasons = blockers({
    changes: dryRun ? "" : git("status", "--porcelain", "--untracked-files=all"),
    ignored: git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...targets)
      .split("\0")
      .filter((file) => file !== ""),
    hidden: hiddenChanges(git("ls-files", "-v", "-z", "--", ...domains.flatMap(touchedByRemoval))),
    unreadable: [...new Set(domains.flatMap(declaredFiles))].filter(
      (file) => !isReadableText(file),
    ),
  });

  if (reasons.length > 0) throw new Error(reasons.join("\n"));
}

/**
 * 1 製品分を撤去してコミットする。失敗したら、その製品の書き換えを元へ戻す。
 *
 * @param domain - 撤去する製品の宣言
 * @throws 撤去かコミットに失敗したとき
 */
function removeAndCommit(domain: ScannerDomain): void {
  const paths = touchedByRemoval(domain).filter((target) => git("ls-files", "--", target) !== "");

  try {
    removeDomain(domain, false);
    git("add", "--", ...paths);
    git("commit", "-m", domain.commitSubject);
  } catch (error) {
    try {
      git("restore", "--staged", "--worktree", "--", ...paths);
    } catch (restoreError) {
      console.error(
        `[${domain.label}] 書き換えを元へ戻せませんでした: ${errorMessage(restoreError)}\n原因を除いてから、次で戻せます: git restore --staged --worktree -- ${paths.join(" ")}`,
      );

      throw error;
    }

    console.error(`[${domain.label}] 失敗したので、この製品の書き換えを元へ戻しました。`);

    throw error;
  }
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
  const remaining = selectRemaining();

  if (remaining.length === 0) {
    console.log("撤去する製品がありません。");
    return;
  }

  ensureRemovable(remaining, dryRun);

  if (dryRun) {
    for (const domain of remaining) removeDomain(domain, true);
    console.log("\n--dry-run のため何も書き換えていません。");
    return;
  }

  for (const domain of remaining) removeAndCommit(domain);
  reportMentions(residualMentions(remaining));
}

const options = parseCommonFlags(process.argv.slice(2));

if (options.help) {
  printUsage();
  process.exit(0);
}

if (options.rest.length > 0) {
  exitWithUsage(new Error(`不明な引数です: ${options.rest.join(" ")}`), printUsage);
}

try {
  run(options.dryRun);
} catch (error) {
  exitWithUsage(error instanceof Error ? error : new Error(String(error)), printUsage);
}
