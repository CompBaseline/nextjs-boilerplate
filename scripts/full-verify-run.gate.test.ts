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

const AGENT_SETTINGS = resolve(import.meta.dirname, "../.claude");
const RUNNER = join(AGENT_SETTINGS, "skills/full-verify/scripts/run.sh");
const COMMANDS = {
  claude: `printf '%s' "$2" >"$ASKED/$$"; echo 問題なし`,
  timeout: 'shift; exec "$@"',
};

vi.setConfig({ testTimeout: 60_000 });

function project(tracked: readonly string[], untracked: readonly string[] = []) {
  const room = realpathSync(mkdtempSync(join(tmpdir(), "full-verify-")));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));
  const root = join(room, "project");
  const bin = join(room, "bin");
  const asked = join(room, "asked");
  const env = { NODE_ENV: "test", PATH: `${bin}:${process.env["PATH"]}`, ASKED: asked } as const;
  const place = (file: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), file.endsWith(".json") ? "{}\n" : "export {};\n");
  };

  for (const directory of [root, bin]) mkdirSync(directory);
  const command = (name: string, body: string): void =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

  for (const [name, body] of Object.entries(COMMANDS)) command(name, body);
  tracked.forEach(place);
  execFileSync("git", ["init", "--quiet"], { cwd: root, env });
  execFileSync("git", ["add", "--all"], { cwd: root, env });
  untracked.forEach(place);

  const run = (...args: readonly string[]) =>
    spawnSync("bash", [RUNNER, ...args], { cwd: root, encoding: "utf8", env, timeout: 20_000 });

  return {
    root,
    asked,
    command,
    run,
    units: (): string[][] => {
      expect(run("--detect-only").status).toBe(0);

      return readFileSync(join(root, "tmp/reviews/_structure/modules.txt"), "utf8")
        .trimEnd()
        .split("\n")
        .map((line) => line.split("\t"));
    },
    prompts: (out: string, ...args: readonly string[]): string[] => {
      for (const directory of [asked, join(root, "tmp")]) {
        rmSync(directory, { recursive: true, force: true });
      }
      mkdirSync(asked);
      mkdirSync(join(root, out), { recursive: true });
      writeFileSync(join(root, out, "architecture.md"), "問題なし\n");
      expect(run("--no-index", "--out", out, ...args).status).toBe(0);

      return readdirSync(asked)
        .map((name) => readFileSync(join(asked, name), "utf8"))
        .sort();
    },
  };
}

describe.skipIf(!existsSync(AGENT_SETTINGS))("full-verify の run.sh", () => {
  it("並列に動かしても、直列と同じ指示を全部の単位へ渡す", () => {
    const { prompts } = project(["package.json", "src/a/a.ts", "src/b's/b.ts", "src/c/c.ts"]);
    const serial = prompts("tmp/elsewhere");

    expect(serial).toHaveLength(3);
    for (const prompt of serial) {
      expect(prompt).toContain(" tmp/elsewhere/_structure/");
      expect(prompt).toContain(" tmp/elsewhere/architecture.md");
    }
    expect(prompts("tmp/elsewhere", "--parallel", "2")).toEqual(serial);
  });

  it("並列の子に渡っていない変数があれば、検証を頼まずに失敗として記録する", () => {
    const { root, command, prompts } = project([
      "package.json",
      "src/a/a.ts",
      "src/b/b.ts",
      "src/c/c.ts",
    ]);

    command("xargs", `unset OUTREL; exec "$(PATH="\${PATH#*:}" command -v xargs)" "$@"`);

    expect(prompts("tmp/reviews", "--parallel", "2")).toHaveLength(1);
    expect(
      readFileSync(join(root, "tmp/reviews/run.err"), "utf8").trimEnd().split("\n").sort(),
    ).toEqual(["FAILED mod_src_b", "FAILED mod_src_c"]);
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
      ["package.json", "packages/a/package.json", 'packages/日本語 "b"/package.json', "src/c/c.ts"],
      ["packages/z/package.json"],
    );

    expect(units()).toEqual([
      ["packages_a", "packages/a"],
      [expect.stringMatching(/^packages_日本語_"b"-\d+$/), 'packages/日本語 "b"'],
    ]);
  });

  it("「_」と空白と区切りだけが違うパスに、別々の id を付ける", () => {
    const { units } = project(["package.json", "src/a_b/a.ts", "src/a b/a.ts"]);

    expect(new Set(units().map(([id]) => id)).size).toBe(2);
  });

  it("ほかのパスのチェックサムで終わるパスにも、別の id を付ける", () => {
    const checksum = execFileSync("cksum", { encoding: "utf8", input: "src/_a" }).split(" ")[0];
    const { units } = project(["package.json", "src/_a/a.ts", `src/a-${checksum}/a.ts`]);

    expect(units().map(([id]) => id)).toEqual(
      expect.arrayContaining([
        `src_a-${checksum}`,
        expect.stringMatching(new RegExp(`^src_a-${checksum}-\\d+$`)),
      ]),
    );
  });

  it("違うパスの id が重なったら、検証を始めずに終了コード 2 で終わる", () => {
    const { command, run } = project(["package.json", "src/a_b/a.ts", "src/a b/a.ts"]);

    command("cksum", "echo 1 1");

    const { status, stderr } = run("--detect-only");

    expect({ status, stderr }).toEqual({
      status: 2,
      stderr: expect.stringContaining("src_a_b-1"),
    });
  });

  it("分ける先が無ければ、ルートを _root という id の 1 単位にする", () => {
    const { root, units } = project(["package.json", "src/a.ts"]);

    expect(units()).toEqual([["_root", root]]);
  });

  it("ルートと、その直下の root という名前のパッケージに、別々の id を付ける", () => {
    const { root, units } = project(["Cargo.toml", "a.rs", "root/Cargo.toml", "root/b.rs"]);

    expect(units().sort()).toEqual([
      ["_root", root],
      ["root", "root"],
    ]);
  });

  it.each([
    ["除いた後に", ["package.json", "src/a.ts"]],
    ["コードが無く、", ["README.md"]],
  ])("ファイルごとの検証で%s対象が 0 件なら、そう告げて終了コード 2 で終わる", (_why, tracked) => {
    const { status, stderr } = project(tracked).run(
      "--detect-only",
      ...["--granularity", "file", "--exclude-path", "src"],
    );

    expect({ status, stderr }).toEqual({
      status: 2,
      stderr: expect.stringContaining("対象ファイルが0件"),
    });
  });

  it("対象から外れた単位の結果は、残したまま集約に入れない", () => {
    const { root, asked, run } = project(["package.json", "src/a/a.ts", "src/b/b.ts"]);
    const added = (): { prompts: string[]; log: string } => {
      rmSync(asked, { recursive: true, force: true });
      mkdirSync(asked);
      const { status, stdout } = run();

      expect(status).toBe(0);

      return {
        prompts: readdirSync(asked).map((name) => readFileSync(join(asked, name), "utf8")),
        log: stdout,
      };
    };

    expect(added().prompts).toHaveLength(4);
    rmSync(join(root, "src/b"), { recursive: true });

    const { prompts, log } = added();

    expect(prompts).toEqual([
      expect.stringContaining("tmp/reviews/_structure/modules.txt を Read"),
    ]);
    expect(prompts.join()).toContain("この一覧に無い mod_*.md は");
    expect(log).toContain("いまのユニットに無い結果 1 件は集約に入れない");
    expect(readFileSync(join(root, "tmp/reviews/_structure/modules.txt"), "utf8")).toBe(
      "src_a\tsrc/a\n",
    );
    expect(existsSync(join(root, "tmp/reviews/mod_src_b.md"))).toBe(true);
    expect(added().prompts).toEqual([]);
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
