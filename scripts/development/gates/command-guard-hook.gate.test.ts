import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const GUARD = resolve(import.meta.dirname, "../../command-guard");

const PASSED = 0;
const REFUSED = 2;

const TIMEOUT_MS = 60_000;

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "command-guard-hook-"));
  cpSync(GUARD, join(root, "scripts/command-guard"), { recursive: true });
  mkdirSync(join(root, ".claude"));
  writeFileSync(
    join(root, ".claude/settings.json"),
    JSON.stringify({ permissions: { deny: ["Bash(make tag-patch *)"] } }),
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function placeParser(code: string) {
  const directory = join(root, "node_modules/unbash");
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ name: "unbash", type: "module", exports: "./index.js" }),
  );
  writeFileSync(join(directory, "index.js"), code);
}

function guard(args: readonly string[], input = "") {
  const result = spawnSync(
    process.execPath,
    ["--no-warnings", join(root, "scripts/command-guard/index.ts"), ...args],
    {
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      input,
      encoding: "utf8",
      timeout: TIMEOUT_MS / 2,
    },
  );
  if (result.error) throw result.error;

  return { status: result.status, reason: result.stderr };
}

function hook(command: string) {
  return guard(["--hook"], JSON.stringify({ tool_input: { command } }));
}

describe("command-guard の入口", () => {
  // ----- 正常系 -----
  it.each([
    ["依存が入っていない", undefined],
    ["依存の形が違う", "export {};"],
    [
      "依存の読み込みに失敗する",
      "export function parse() {}\nexport function forEachChild() {}\nthrow new Error('読めない');",
    ],
  ])(
    "%sとき、読み取りを使わない判定で止めるか通すかを決める",
    (_state, code) => {
      if (code !== undefined) placeParser(code);

      const refused = hook("ls && make tag-patch");

      expect(refused.status).toBe(REFUSED);
      expect(refused.reason).toContain("make tag-patch は permissions.deny が塞いでいる操作です");
      expect(hook("ls").status).toBe(PASSED);
    },
    TIMEOUT_MS,
  );

  it(
    "設定が読めなければ通す",
    () => {
      rmSync(join(root, ".claude/settings.json"));

      expect(hook("make tag-patch").status).toBe(PASSED);
    },
    TIMEOUT_MS,
  );

  // ----- 異常系 -----
  it.each([
    ["終わらない", "for (;;);"],
    ["例外で終わる", "throw new Error('壊れた');"],
  ])(
    "読み取りが%sとき、判定できないとして止める",
    (_state, body) => {
      placeParser(`export function parse() { ${body} }\nexport function forEachChild() {}\n`);

      const refused = hook("ls");

      expect(refused.status).toBe(REFUSED);
      expect(refused.reason).toContain("塞いだ操作を含むかを判定できない");
    },
    TIMEOUT_MS,
  );

  it(
    "直に呼んだときは、塞いだ操作と、判定できない行を、別の終了コードで返す",
    () => {
      expect(guard(["ls", "&&", "make", "tag-patch"]).status).toBe(1);

      placeParser(
        "export function parse() { throw new Error('壊れた'); }\nexport function forEachChild() {}\n",
      );

      expect(guard(["ls"]).status).toBe(2);
    },
    TIMEOUT_MS,
  );
});
