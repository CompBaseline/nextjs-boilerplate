import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const RUNNER = resolve(import.meta.dirname, "../.claude/skills/full-verify/scripts/run.sh");

vi.setConfig({ testTimeout: 30_000 });

function project(tracked: readonly string[], untracked: readonly string[] = []) {
  const room = realpathSync(mkdtempSync(join(tmpdir(), "full-verify-")));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));
  const [root, bin, asked] = ["project", "bin", "asked"].map((name) => join(room, name)) as [
    string,
    string,
    string,
  ];
  const env = { NODE_ENV: "test", PATH: `${bin}:${process.env["PATH"]}`, ASKED: asked } as const;
  const place = (file: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), file.endsWith(".json") ? "{}\n" : "export {};\n");
  };

  for (const directory of [root, bin]) mkdirSync(directory);
  writeFileSync(
    join(bin, "claude"),
    '#!/bin/sh\nprintf \'%s\' "$2" >"$ASKED/$$"\necho 問題なし\n',
    { mode: 0o755 },
  );
  tracked.forEach(place);
  execFileSync("git", ["init", "--quiet"], { cwd: root, env });
  execFileSync("git", ["add", "--all"], { cwd: root, env });
  untracked.forEach(place);

  const run = (...args: readonly string[]) =>
    spawnSync("bash", [RUNNER, ...args], { cwd: root, encoding: "utf8", env, timeout: 20_000 });

  return {
    run,
    units: (): string[][] => {
      expect(run("--detect-only").status).toBe(0);

      return readFileSync(join(root, "tmp/reviews/_structure/modules.txt"), "utf8")
        .trimEnd()
        .split("\n")
        .map((line) => line.split("\t"));
    },
    prompts: (...args: readonly string[]): string[] => {
      for (const directory of [asked, join(root, "tmp")]) {
        rmSync(directory, { recursive: true, force: true });
      }
      mkdirSync(asked);
      mkdirSync(join(root, "tmp/reviews"), { recursive: true });
      writeFileSync(join(root, "tmp/reviews/architecture.md"), "問題なし\n");
      expect(run("--no-index", ...args).status).toBe(0);

      return readdirSync(asked)
        .map((name) => readFileSync(join(asked, name), "utf8"))
        .sort();
    },
  };
}

describe.skipIf(!existsSync(RUNNER))("full-verify の run.sh", () => {
  it("並列に動かしても、直列と同じ指示を全部の単位へ渡す", () => {
    const { prompts } = project(["package.json", "src/a/a.ts", "src/b/b.ts", "src/c/c.ts"]);
    const serial = prompts();

    expect(serial).toHaveLength(3);
    for (const prompt of serial) {
      expect(prompt).toContain(" tmp/reviews/_structure/");
      expect(prompt).toContain(" tmp/reviews/architecture.md");
    }
    expect(prompts("--parallel", "2")).toEqual(serial);
  });

  it("ルートのほかのパッケージが 1 つなら、src の直下だけを単位にする", () => {
    const { units } = project(
      [
        "package.json",
        "docs-viewer/package.json",
        "docs-viewer/src/v.ts",
        "src/a/a.ts",
        "src/b/b.ts",
      ],
      [".next/package.json", "tmp/review/copy/package.json"],
    );

    expect(units()).toEqual([
      ["src_a", "src/a"],
      ["src_b", "src/b"],
    ]);
  });

  it("ルートのほかにパッケージが 2 つ以上あれば、追跡しているパッケージだけを単位にする", () => {
    const { units } = project(
      ["package.json", "packages/a/package.json", "packages/b/package.json", "src/c/c.ts"],
      ["packages/z/package.json"],
    );

    expect(units()).toEqual([
      ["packages_a", "packages/a"],
      ["packages_b", "packages/b"],
    ]);
  });

  it("分ける先が無ければ、ルートを root という id の 1 単位にする", () => {
    const { units } = project(["package.json", "src/a.ts"]);

    expect(units().map(([id]) => id)).toEqual(["root"]);
  });

  it.each([
    "--effort",
    "--module-depth",
    "--parallel",
    "--timeout",
    "--granularity",
    "--exclude-ext",
    "--out",
    "--exclude-path",
  ])("%s に値が無ければ、その名前を告げて終了コード 2 で終わる", (flag) => {
    const { status, stderr } = project(["package.json"]).run("--detect-only", flag);

    expect({ status, stderr }).toEqual({ status: 2, stderr: `${flag} には値が要ります\n` });
  });
});
