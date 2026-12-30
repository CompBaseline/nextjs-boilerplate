import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ROOT_DIR } from "../lib/runtime";
import { SCANNER_DOMAINS } from "./scanner-manifest";
import { declaredFiles, isPresent } from "./scanner-removal";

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

const COPIED = [
  ".github",
  "scripts",
  "package.json",
  "tsconfig.json",
  ...SCANNER_DOMAINS.flatMap((domain) => [...domain.paths, ...declaredFiles(domain)]),
].filter((target) => existsSync(join(ROOT_DIR, target)));

/** 撤去していない製品。撤去した後のリポジトリでは減る。 */
const remaining = SCANNER_DOMAINS.filter((domain) => {
  const marker = join(ROOT_DIR, domain.presenceMarker);

  return isPresent(domain, existsSync(marker) ? readFileSync(marker, "utf8") : null);
});
const subjects = remaining.map((domain) => domain.commitSubject);

let room: string;
let app: string;

function git(...args: readonly string[]): string {
  return execFileSync("git", args, { cwd: app, env, encoding: "utf8" }).trim();
}

/** 初めのコミットより後に積まれたコミットの件名。古い順。 */
function removals(): readonly string[] {
  return git("log", "--reverse", "--format=%s").split("\n").slice(1);
}

function removeScanners() {
  const { status, stdout, stderr } = spawnSync(
    join(ROOT_DIR, "node_modules/.bin/tsx"),
    [join(app, "scripts/setup/remove-licensed-scanners")],
    { cwd: app, env, encoding: "utf8", timeout: 25_000 },
  );

  return { status, stdout, stderr };
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "remove-licensed-scanners-"));
  app = join(room, "app");
  mkdirSync(app);
  symlinkSync(join(ROOT_DIR, "node_modules"), join(room, "node_modules"));

  for (const target of COPIED) {
    cpSync(join(ROOT_DIR, target), join(app, target), { recursive: true });
  }

  git("init", "--quiet", "--initial-branch=main");
  git("add", "--all");
  git("commit", "--quiet", "-m", "はじめ");
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

describe("remove-licensed-scanners の入口", { timeout: 60_000 }, () => {
  // ----- 正常系 -----
  it("残っている製品を 1 つずつコミットし、もう一度動かすと何もせずに 0 で終わる", () => {
    expect(removeScanners().status).toBe(0);
    expect(removals()).toEqual(subjects);
    expect(git("status", "--porcelain")).toBe("");

    const { status, stdout } = removeScanners();

    expect(status).toBe(0);
    expect(stdout).toContain("撤去する製品がありません。");
    expect(removals()).toEqual(subjects);
    expect(git("status", "--porcelain")).toBe("");
  });

  // ----- 異常系 -----
  it.skipIf(remaining.length === 0)("未コミットの変更があれば、何も書き換えずに 1 で終わる", () => {
    writeFileSync(join(app, "書きかけ.md"), "書きかけ\n");
    const before = git("status", "--porcelain");

    const { status, stderr } = removeScanners();

    expect(status).toBe(1);
    expect(stderr).toContain("未コミットの変更");
    expect(removals()).toEqual([]);
    expect(git("status", "--porcelain")).toBe(before);
  });

  it.skipIf(remaining.length === 0)(
    "途中の製品で失敗すれば、先のコミットを残してその製品の書き換えを戻し、もう一度動かすと最後まで進む",
    () => {
      const failing = Math.floor(subjects.length / 2);
      const hook = join(app, ".git/hooks/commit-msg");
      mkdirSync(join(app, ".git/hooks"), { recursive: true });
      writeFileSync(hook, `#!/bin/sh\n! grep -qF '${subjects[failing]}' "$1"\n`, { mode: 0o755 });

      const { status, stderr } = removeScanners();

      expect(status).toBe(1);
      expect(stderr).toContain("書き換えは元へ戻しました。");
      expect(removals()).toEqual(subjects.slice(0, failing));
      expect(git("status", "--porcelain")).toBe("");

      rmSync(hook);

      expect(removeScanners().status).toBe(0);
      expect(removals()).toEqual(subjects);
      expect(git("status", "--porcelain")).toBe("");
    },
  );
});
