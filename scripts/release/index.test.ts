import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const NOTES = "## 概要\n\n直した。\n";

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
let origin: string;

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/**
 * 偽の `git` と `gh` を先に置いて、入口を起動する。
 *
 * @param push - タグの送信の落ち方。`lost` は送れた後に失敗し、`rival` は別の人の同名のタグが先に在る
 * @returns 終了コード、標準出力、`gh` が受け取った物
 */
function release(push: "lost" | "rival") {
  const called = join(room, "called");
  const { status, stdout } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    [join(ROOT, "scripts/release"), "tag", "patch"],
    {
      cwd: app,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...env,
        PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
        REAL_PATH: process.env["PATH"],
        ORIGIN: origin,
        CALLED: called,
        PUSH: push,
      },
    },
  );

  return {
    status,
    stdout,
    gh: existsSync(called) ? JSON.parse(readFileSync(called, "utf8")) : undefined,
  };
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "release-"));
  app = join(room, "app");
  origin = join(room, "origin.git");
  mkdirSync(join(room, "bin"));
  writeFileSync(
    join(room, "bin/git"),
    `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const real = (...given) =>
  spawnSync("git", given, { stdio: "inherit", env: { ...process.env, PATH: process.env.REAL_PATH } }).status;
if (args[0] === "remote" && args[1] === "get-url") {
  console.log("https://github.com/owner/app.git");
} else if (args[0] === "push") {
  if (process.env.PUSH === "lost") real(...args);
  else real("--git-dir", process.env.ORIGIN, "tag", "-a", "v1.0.1", "-m", "別の人のタグ", "production");
  process.exitCode = 1;
} else {
  process.exitCode = real(...args);
}
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(room, "bin/gh"),
    `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
writeFileSync(process.env.CALLED, JSON.stringify({ args: process.argv.slice(2), input: readFileSync(0, "utf8") }));
`,
    { mode: 0o755 },
  );
  git(room, "init", "--quiet", "--bare", "--initial-branch=production", "origin.git");
  git(room, "init", "--quiet", "--initial-branch=production", "app");
  git(app, "remote", "add", "origin", origin);
  mkdirSync(join(app, ".github/release"), { recursive: true });
  writeFileSync(join(app, ".github/release/v1.0.1.md"), NOTES);
  git(app, "add", ".github/release/v1.0.1.md");
  git(app, "commit", "--quiet", "-m", "ノート");
  git(app, "tag", "v1.0.0");
  git(app, "push", "--quiet", "origin", "production", "v1.0.0");
  git(app, "switch", "--quiet", "-c", "feature/x");
  writeFileSync(join(app, ".github/release/v1.0.1.md"), "書きかけ");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("release tag の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it("送れた後に送信が失敗で終わっても、同じタグが在れば Release を作る", () => {
    const { status, gh } = release("lost");

    expect(status).toBe(0);
    expect(gh).toMatchObject({ input: NOTES });
    expect(gh.args).toEqual(expect.arrayContaining(["v1.0.1", "--repo", "github.com/owner/app"]));
  });

  it("手元のブランチも、書きかけのファイルも、そのまま残す", () => {
    expect(release("lost").status).toBe(0);
    expect(git(app, "branch", "--show-current")).toBe("feature/x");
    expect(readFileSync(join(app, ".github/release/v1.0.1.md"), "utf8")).toBe("書きかけ");
  });

  // ----- 異常系 -----
  it("送信が失敗し、中身の違う同名のタグが在れば、Release を作らずに案内して止まる", () => {
    const { status, stdout, gh } = release("rival");

    expect(git(origin, "tag", "-l", "--format=%(contents:subject)", "v1.0.1")).toBe("別の人のタグ");
    expect(gh).toBeUndefined();
    expect(status).toBe(1);
    expect(stdout).toContain("タグ v1.0.1 を送れたことを確かめられません");
  });
});
