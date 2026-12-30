import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const LINE = "release/v1.0.0";

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  NODE_ENV: "test" as const,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

let room: string;
let app: string;
let seed: string;

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

function commit(cwd: string, name: string, content: string): string {
  writeFileSync(join(cwd, name), content);
  git(cwd, "add", name);
  git(cwd, "commit", "--quiet", "-m", content);

  return git(cwd, "rev-parse", "HEAD");
}

function advance(name: string, content: string): string {
  const sha = commit(seed, name, content);

  git(seed, "push", "--quiet", "origin", LINE);

  return sha;
}

function baseMerge() {
  const { status, stdout, stderr } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    [join(ROOT, "scripts/base-merge"), `--base=${LINE}`],
    { cwd: app, env, encoding: "utf8", timeout: 20_000 },
  );

  return { status, stdout, stderr };
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "base-merge-"));
  seed = join(room, "seed");
  app = join(room, "app");
  git(room, "init", "--quiet", "--bare", `--initial-branch=${LINE}`, "origin.git");
  git(room, "init", "--quiet", `--initial-branch=${LINE}`, "seed");
  git(seed, "remote", "add", "origin", join(room, "origin.git"));
  advance("手順.md", "はじめ");
  git(room, "clone", "--quiet", join(room, "origin.git"), "app");
  git(app, "switch", "--quiet", "-c", "feature/x");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("base-merge の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("線の先端を履歴に入れ、0 で終わる", () => {
    const tip = advance("base.md", "線の変更");
    commit(app, "own.md", "自分の変更");

    expect(baseMerge()).toMatchObject({ status: 0, stdout: "" });
    expect(git(app, "rev-parse", "HEAD^2")).toBe(tip);
  });

  it("手元の fetch の設定が線を含まなくても、最新の先端を取り込む", () => {
    const tip = advance("base.md", "線の変更");
    git(app, "config", "remote.origin.fetch", "+refs/heads/other:refs/remotes/origin/other");

    expect(baseMerge().status).toBe(0);
    expect(git(app, "rev-parse", "HEAD")).toBe(tip);
  });

  // ----- 異常系 -----
  it("衝突すれば、未解決のパスだけを標準出力へ出し、1 で終わる", () => {
    advance("手順.md", "線の変更");
    commit(app, "手順.md", "自分の変更");

    const { status, stdout, stderr } = baseMerge();

    expect({ status, stdout }).toEqual({ status: 1, stdout: "手順.md\n" });
    expect(stderr).toContain("終了理由: 衝突（未解決のパスが 1 件");
  });

  it("設定のせいで履歴に入らないまま git が成功しても、2 で終わる", () => {
    advance("base.md", "線の変更");
    git(app, "config", "branch.feature/x.mergeOptions", "--squash");

    const { status, stderr } = baseMerge();

    expect(status).toBe(2);
    expect(stderr).toContain("終了理由: 衝突ではない理由で");
  });
});
