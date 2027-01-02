import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";

const configuration = z.object({
  hooks: z.record(
    z.string(),
    z.array(
      z.object({
        matcher: z.string().default(""),
        hooks: z.array(z.object({ command: z.string() })),
      }),
    ),
  ),
});

const COMMANDS = Object.entries(
  configuration.parse(
    JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, "../../../.codex/hooks.json"), "utf8"),
    ),
  ).hooks,
).flatMap(([event, groups]) =>
  groups.flatMap(({ matcher, hooks }) => hooks.map(({ command }) => ({ event, matcher, command }))),
);

const SCRIPTS = [
  ".agents/doc-router/route.sh",
  ".agents/closed-loop/marks.sh",
  ".agents/closed-loop/send.sh",
  ".codex/hooks/load-codex-instructions.sh",
];

const GIT_VARIABLES = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
  .trim()
  .split("\n");

function setup() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "codex-hooks-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const name of GIT_VARIABLES) Reflect.deleteProperty(env, name);

  for (const checkout of ["opened", "other"]) {
    execFileSync("git", ["init", "-q", path.join(root, checkout)], { env });
    for (const script of SCRIPTS) {
      const file = path.join(root, checkout, script);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(
        file,
        `#!/bin/sh\nprintf '%s' '${checkout} ${path.basename(script)}' "\${GIT_DIR+ GIT_DIR}"\nfor arg in "$@"; do printf ' [%s]' "$arg"; done\necho\n`,
        {
          mode: 0o700,
        },
      );
    }
  }

  return { root, env };
}

describe("Codex のフックが動く場面", () => {
  it.each([
    ["PreToolUse", ["apply_patch"]],
    ["SessionStart", ["startup", "resume", "clear", "compact", "fork"]],
    ["PreCompact", ["manual"]],
    ["SessionEnd", [""]],
  ])("%s は、決めた場面のすべてで動く", (event, scenes) => {
    const matchers = COMMANDS.filter((hook) => hook.event === event).map(({ matcher }) => matcher);

    expect(matchers.length).toBeGreaterThan(0);
    for (const matcher of matchers) {
      expect(scenes.filter((scene) => !new RegExp(matcher).test(scene))).toEqual([]);
    }
  });
});

describe("Codex のフックが選ぶチェックアウト", () => {
  it.each([
    ["引き継いだ環境変数が無いとき", false],
    ["引き継いだ環境変数が別のチェックアウトを指すとき", true],
  ])("%s、開いた側のスクリプトだけを、決まった引数で動かす", (_, redirected) => {
    const { root, env } = setup();
    const other = path.join(root, "other");
    const runs = COMMANDS.map(({ event, command }) => {
      const { status, stdout, stderr } = spawnSync("/bin/sh", ["-c", command], {
        cwd: path.join(root, "opened"),
        env: redirected ? { ...env, GIT_DIR: path.join(other, ".git"), GIT_WORK_TREE: other } : env,
        encoding: "utf8",
        timeout: 10_000,
      });
      expect({ status, stderr }, command).toEqual({ status: 0, stderr: "" });

      return [event, ...stdout.trim().split("\n")];
    });

    expect(runs).toEqual([
      ["PreToolUse", "opened route.sh [--hook]"],
      ["SessionStart", "opened load-codex-instructions.sh"],
      [
        "SessionStart",
        "opened marks.sh [--hook] [session-start] [codex]",
        "opened send.sh [--hook]",
      ],
      ["PreCompact", "opened marks.sh [--hook] [pre-compact] [codex]"],
      ["SessionEnd", "opened marks.sh [--hook] [session-end] [codex]"],
    ]);
  });
});
