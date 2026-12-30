import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const DESTINATION = "refs/heads/snapshot/feature/x";

const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  NODE_ENV: "test" as const,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  LC_ALL: "C",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

let room: string;
let app: string;
let store: string;
let root: string;

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/**
 * 偽の `git` を先に置いて、送信の入口を起動する。
 *
 * @param disturbance - `failAt` はその git の操作を失敗させ、`moveAt` は保存先を触るその操作の直前に、
 *   保存先を別のコミットへ動かす
 * @returns 終了コードと標準エラー出力
 */
function push(disturbance: { failAt?: string; moveAt?: string } = {}) {
  const { status, stderr } = spawnSync(
    join(ROOT, "node_modules/.bin/tsx"),
    [join(ROOT, "scripts/baseline-store"), "push", "feature/x"],
    {
      cwd: app,
      encoding: "utf8",
      timeout: 20_000,
      env: {
        ...env,
        PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
        REAL_PATH: process.env["PATH"],
        STORE: store,
        MOVE_TO: root,
        FAIL_AT: disturbance.failAt ?? "",
        MOVE_AT: disturbance.moveAt ?? "",
      },
    },
  );

  return { status, stderr };
}

function pointer(): string {
  return git(app, "rev-parse", ":baseline/images");
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "baseline-store-"));
  app = join(room, "app");
  store = join(room, "store.git");
  mkdirSync(join(room, "bin"));
  writeFileSync(
    join(room, "bin/git"),
    `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const command = args[0] === "-C" ? args[2] : args[0];
const real = (...given) =>
  spawnSync("git", given, { stdio: "inherit", env: { ...process.env, PATH: process.env.REAL_PATH } }).status;
if (command === process.env.MOVE_AT && args.at(-1).endsWith("${DESTINATION}")) {
  real("--git-dir", process.env.STORE, "update-ref", "${DESTINATION}", process.env.MOVE_TO);
}
process.exitCode = command === process.env.FAIL_AT ? 1 : real(...args);
`,
    { mode: 0o755 },
  );

  const seed = join(room, "seed");
  git(room, "init", "--quiet", "--bare", "--initial-branch=main", "store.git");
  git(room, "init", "--quiet", "--initial-branch=main", "seed");
  writeFileSync(join(seed, "a.png"), "前の画像");
  git(seed, "add", "a.png");
  git(seed, "commit", "--quiet", "-m", "根");
  git(seed, "push", "--quiet", store, "main");
  root = git(seed, "rev-parse", "HEAD");

  git(room, "init", "--quiet", "--initial-branch=feature/x", "app");
  git(app, "clone", "--quiet", store, "baseline/images");
  git(app, "update-index", "--add", "--cacheinfo", `160000,${root},baseline/images`);
  writeFileSync(join(app, "baseline/images/a.png"), "撮り直した画像");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("baseline-store push の入口", { timeout: 30_000 }, () => {
  // ----- 正常系 -----
  it.each(["push", "update-index", "reset"])(
    "git の %s で落ちても、同じ操作でやり直せて、送った先と親の指し先がそろう",
    (failAt) => {
      expect(push({ failAt }).status).toBe(1);

      expect(push().status).toBe(0);
      expect(pointer()).not.toBe(root);
      expect(pointer()).toBe(git(store, "rev-parse", DESTINATION));
      expect(git(join(app, "baseline/images"), "rev-parse", "HEAD")).toBe(pointer());
    },
  );

  // ----- 異常系 -----
  it.each([
    ["fetch", "別の撮り直しが保存先へ入りました"],
    ["push", "stale info"],
  ])(
    "やり直しの %s の直前に保存先が別の一式へ替わっていれば、上書きも指し先の更新もせずに止まる",
    (moveAt, reason) => {
      push({ failAt: "update-index" });

      expect(push({ moveAt })).toEqual({ status: 1, stderr: expect.stringContaining(reason) });
      expect(git(store, "rev-parse", DESTINATION)).toBe(root);
      expect(pointer()).toBe(root);
    },
  );
});
