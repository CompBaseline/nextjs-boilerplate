import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { COMMIT_SHA, mergeGroupHeads } from "./commits.ts";

const BASELINE = "baseline/images";

/**
 * GitHub または Git の取得結果を文字列で受け取る。
 * @param command - 実行するコマンド。
 * @param args - コマンドに渡す引数。
 * @returns 末尾の空白を除いた標準出力。
 * @throws コマンドの実行が失敗した場合。
 */
function run(command: string, ...args: string[]): string {
  return execFileSync(command, args, { encoding: "utf8" }).trimEnd();
}

/**
 * 検査するマージグループに属する PR と、基準画像の参照が変わったかを後続ジョブに渡す。
 * @throws チェックアウト、履歴、GitHub 上の PR の対応を確定できない場合。
 */
function main(): void {
  const {
    GITHUB_REPOSITORY: repository,
    GITHUB_OUTPUT: output,
    BASE_REF: ref,
    BASE_SHA: base,
    HEAD_SHA: head,
  } = process.env;
  if (
    !repository ||
    !output ||
    !ref?.startsWith("refs/heads/") ||
    !base ||
    !head ||
    !COMMIT_SHA.test(base) ||
    !COMMIT_SHA.test(head)
  ) {
    throw new Error("マージグループのリポジトリ、base、head を確認できません");
  }
  if (run("git", "rev-parse", "HEAD") !== head) {
    throw new Error("チェックアウトしたコミットがマージグループの head と一致しません");
  }
  const branch = ref.slice("refs/heads/".length);
  const commits = run(
    "git",
    "rev-list",
    "--first-parent",
    "--reverse",
    "--parents",
    `${base}..${head}`,
  );
  const prs = mergeGroupHeads(commits, base, head).map((sha) => {
    const rows = run(
      "gh",
      "api",
      "--paginate",
      `repos/${repository}/commits/${sha}/pulls?per_page=100`,
      "--jq",
      '.[] | select(.state == "open") | {number, base: .base.ref, sha: .head.sha, ref: .head.ref, repository: .head.repo.full_name}',
    );
    const matches = rows
      .split("\n")
      .filter(Boolean)
      .map(
        (
          row,
        ): { number: number; base: string; sha: string; ref: string; repository: string | null } =>
          JSON.parse(row),
      )
      .filter((candidate) => candidate.base === branch && candidate.sha === sha);
    const [pr] = matches;
    if (
      matches.length !== 1 ||
      !pr ||
      !Number.isSafeInteger(pr.number) ||
      pr.number < 1 ||
      typeof pr.ref !== "string" ||
      !pr.ref
    ) {
      throw new Error("マージグループに含まれる PR を一意に確認できません");
    }
    return { number: pr.number, sha: pr.sha, ref: pr.ref, repository: pr.repository };
  });
  const changed = run("git", "diff", "--name-only", base, head, "--", BASELINE) !== "";
  const sameRepository = prs.every((pr) => pr.repository === repository);
  appendFileSync(
    output,
    `prs=${JSON.stringify(prs)}\nbaseline_changed=${changed}\nsame_repository=${sameRepository}\n`,
  );
}

if (import.meta.main) main();
