#!/usr/bin/env node

// ベースブランチをいまのブランチへ取り込む入口。
//
//   base-merge [--base=<ref>] [--dry-run]
//
// ベースの解き方・rebase しないこと・拒む状態・終わり方は [README](README.md) が持つ。
// ベースの判定は [base-branch](../base-branch/README.md) と共有する。
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

import { selectLatestReleaseLine } from "../base-branch/resolve.js";
import { errorMessage } from "../lib/error-message.js";
import {
  baseOverride,
  type CommandOutcome,
  conflictedPaths,
  invalidArguments,
  isBaselineStale,
  isDryRun,
  judgeMergeEnd,
  readPullRequestBase,
  readRefPresence,
  refuseDirtyTree,
  refuseProtectedBranch,
  STALE_BASELINE_MESSAGE,
} from "./resolve.js";

/** 実状態を問い合わせるリモート。 */
const REMOTE = "origin";

/** リリースラインだけを引く参照の glob。 */
const RELEASE_REFS = "refs/heads/release/*";

/** 基準画像のサブモジュールの位置。 */
const BASELINE_PATH = "baseline/images";

/** git 1 回あたりの上限。ネットワーク越しなので余裕を持たせる。 */
const TIMEOUT_MS = 60_000;

/**
 * 保護ブランチと汚れた作業ツリーを拒んでから、ベースを取り込む。
 *
 * @param argv - コマンドライン引数
 */
function main(argv: readonly string[]): void {
  const usage = invalidArguments(argv);

  if (usage !== null) {
    fail(usage);
  }

  const guard =
    refuseProtectedBranch(git(["rev-parse", "--abbrev-ref", "HEAD"])) ??
    refuseDirtyTree(git(["status", "--porcelain"]));

  if (guard !== null) {
    fail(guard);
  }

  const base = baseOverride(argv) ?? resolveBase();

  console.error(`ベース: ${base}`);

  if (isDryRun(argv)) {
    finish("--dry-run のため、取り込みは行いません", 0);
  }

  // 追跡する ref を明示する。手元の fetch の設定がこの線を含まないと、origin/<線> は古いまま残る。
  git(["fetch", REMOTE, `+refs/heads/${base}:refs/remotes/${REMOTE}/${base}`]);
  merge(`${REMOTE}/${base}`);
}

/**
 * PR のベース。PR が無ければ origin の最新のリリースライン。
 *
 * @remarks
 * PR のベースを最優先にする理由は [README](README.md#the-prs-baserefname-is-the-strongest-source-of-the-base)。
 *
 * @returns 取り込むベースのブランチ名
 */
function resolveBase(): string {
  const found = readPullRequestBase(
    attempt("gh", ["pr", "view", "--json", "baseRefName", "-q", ".baseRefName"]),
  );

  if (found.kind === "found") {
    return found.base;
  }

  if (found.kind === "unknown") {
    fail(
      `PR の有無を確かめられません: ${found.reason}\n   取り込むベースが分かっていれば、BASE=<線> を渡してください`,
    );
  }

  console.error("このブランチの PR が無いので、最新のリリースラインを取り込みます");

  return selectLatestReleaseLine(git(["ls-remote", "--heads", REMOTE, RELEASE_REFS]));
}

/**
 * マージを試み、終わり方を決めて報告する。
 *
 * @remarks
 * 上限時間を付けません。マージの後の hook が、基準画像を取りに行くことがあります。
 *
 * @param ref - 取り込む参照
 */
function merge(ref: string): void {
  // 並行する別の作業ツリーの fetch で ref が動いても、取り込む物と照らす物が同じになるよう、SHA で渡す。
  const target = git(["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  const message = `Merge remote-tracking branch '${ref}' into ${branch}`;
  // stdout はパスだけに空けてあるので、git の出力は両方とも stderr へ流す。
  const { status } = spawnSync("git", ["merge", "--no-edit", "-m", message, target], {
    stdio: ["ignore", 2, 2],
  });
  const unmerged = attempt("git", ["diff", "-z", "--name-only", "--diff-filter=U"]);
  const conflicted = unmerged.succeeded ? conflictedPaths(unmerged.stdout) : null;
  const end = judgeMergeEnd({
    succeeded: status === 0,
    conflicted,
    inProgress: readRefPresence(attempt("git", ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])),
    contained: attempt("git", ["merge-base", "--is-ancestor", target, "HEAD"]).succeeded,
  });

  if (end.exitCode === 1) {
    for (const path of conflicted ?? []) {
      console.log(path);
    }
  }

  if (end.exitCode !== 2 && hasStaleBaseline()) {
    console.error(STALE_BASELINE_MESSAGE);
  }

  console.error(`終了理由: ${end.reason}`);
  // `process.exit` で終えると、パイプへ書きかけのパスが失われ得る。
  process.exitCode = end.exitCode;
}

/**
 * 手元の基準画像が、取り込んだ後の指し先とずれているかを調べる。
 *
 * @returns ずれていれば true。置き場を取り込んでいなければ false
 */
function hasStaleBaseline(): boolean {
  // 取り込んでいない置き場で git を走らせると、親のリポジトリの HEAD が返る。
  if (!existsSync(`${BASELINE_PATH}/.git`)) return false;

  const staged = attempt("git", ["ls-files", "--stage", "--", BASELINE_PATH]);
  const head = attempt("git", ["-C", BASELINE_PATH, "rev-parse", "--verify", "HEAD"]);

  return isBaselineStale(staged.stdout, head.succeeded ? head.stdout.trim() : null);
}

/**
 * git を実行して stdout を返す。失敗は例外にする。
 *
 * @param args - git へ渡す引数
 * @returns 標準出力
 * @throws git が非ゼロで終わったとき、または上限時間を超えたとき
 */
function git(args: readonly string[]): string {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: TIMEOUT_MS,
  });
}

/**
 * コマンドを走らせ、失敗も例外にせず、終わり方として返す。
 *
 * @param command - 実行するコマンド
 * @param args - コマンドへ渡す引数
 * @returns 終わり方
 */
function attempt(command: string, args: readonly string[]): CommandOutcome {
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
  });

  return {
    succeeded: status === 0,
    exitCode: status,
    stdout: stdout ?? "",
    stderr: error === undefined ? stderr : error.message,
  };
}

/**
 * 終わり方の 1 行を出して終える。
 *
 * @param reason - 終わり方
 * @param exitCode - 終了コード
 */
function finish(reason: string, exitCode: number): never {
  console.error(`終了理由: ${reason}`);
  process.exit(exitCode);
}

/**
 * 取り込みを始める前に止める。
 *
 * @param message - 止めた理由
 */
function fail(message: string): never {
  console.error(`❌ ${message}`);
  finish("取り込む前に止まりました", 1);
}

/* istanbul ignore next -- CLI entry。起動経路は make base-merge が実地で通す。 */
try {
  main(process.argv.slice(2));
} catch (error) {
  fail(errorMessage(error));
}
