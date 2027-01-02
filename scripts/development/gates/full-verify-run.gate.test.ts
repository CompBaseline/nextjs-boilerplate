import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

const AGENT_SETTINGS = resolve(import.meta.dirname, "../../../.claude");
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
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });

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

const hashOf = (path: string): string =>
  execFileSync("git", ["hash-object", "--stdin"], { encoding: "utf8", input: path }).trim();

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
    ).toEqual([
      expect.stringMatching(/^FAILED mod_src_b__/),
      expect.stringMatching(/^FAILED mod_src_c__/),
    ]);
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
      [expect.stringMatching(/^src_a__/), "src/a"],
      [expect.stringMatching(/^src_b__/), "src/b"],
    ]);
  });

  it("ルートのほかにパッケージが 2 つ以上あれば、追跡しているパッケージだけを単位にする", () => {
    const { units } = project(
      ["package.json", "packages/a/package.json", 'packages/日本語 "b"/package.json', "src/c/c.ts"],
      ["packages/z/package.json"],
    );

    expect(units()).toEqual([
      [expect.any(String), "packages/a"],
      [expect.any(String), 'packages/日本語 "b"'],
    ]);
  });

  it("どのパスにも、使える文字だけの、ほかと重ならない id を付ける", () => {
    const paths = ["-n", "a b", "a/b", "a_b", "root", "日本", "英語"];
    const { root, units } = project(
      ["", ...paths.map((path) => `${path}/`)].flatMap((at) => [`${at}Cargo.toml`, `${at}a.rs`]),
    );
    const found = units();

    expect(found.map(([, path]) => path).sort()).toEqual([root, ...paths].sort());
    expect(new Map(found.map(([id, path]) => [path, id]))).toEqual(
      new Map([
        [root, `root__${hashOf("")}`],
        ["-n", `-n__${hashOf("-n")}`],
        ["a b", `a_b__${hashOf("a b")}`],
        ["a/b", `a_b__${hashOf("a/b")}`],
        ["a_b", `a_b__${hashOf("a_b")}`],
        ["root", `root__${hashOf("root")}`],
        ["日本", `${"_".repeat(8)}${hashOf("日本")}`],
        ["英語", `${"_".repeat(8)}${hashOf("英語")}`],
      ]),
    );
  });

  it("長いパスの単位も、結果をファイルに残す", () => {
    const path = `src/${"a_".repeat(120)}end`;
    const { root, units, prompts } = project(["package.json", `${path}/a.ts`]);
    const id = `_${"a_".repeat(38)}end__${hashOf(path)}`;

    expect(units()).toEqual([[id, path]]);
    expect(prompts("tmp/reviews")).toHaveLength(1);
    expect(readFileSync(join(root, `tmp/reviews/mod_${id}.md`), "utf8")).toBe("問題なし\n");
  });

  it("違うパスの id が重なったら、検証を始めずに終了コード 2 で終わる", () => {
    const { command, run } = project(["package.json", "src/a_b/a.ts", "src/a b/a.ts"]);

    command(
      "git",
      `[ "$1" != hash-object ] || { echo 1; exit; }; exec "$(PATH="\${PATH#*:}" command -v git)" "$@"`,
    );

    const { status, stderr } = run("--detect-only");

    expect({ status, stderr }).toEqual({
      status: 2,
      stderr: expect.stringContaining("src_a_b__1"),
    });
  });

  it("id のハッシュを作れなければ、検証を始めずに終了コード 2 で終わる", () => {
    const { command, run } = project(["package.json", "src/a/a.ts", "src/b/b.ts"]);

    command(
      "git",
      `[ "$1" != hash-object ] || { echo 1; exit 128; }; exec "$(PATH="\${PATH#*:}" command -v git)" "$@"`,
    );

    const { status, stderr } = run("--detect-only");

    expect({ status, stderr }).toEqual({
      status: 2,
      stderr: expect.stringContaining("ID を作れない"),
    });
  });

  it("分ける先が無ければ、ルートを 1 単位にする", () => {
    const { root, units } = project(["package.json", "src/a.ts"]);

    expect(units()).toEqual([[expect.stringMatching(/^root__/), root]]);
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

  it("結果が集約より新しいか欠けている間は、進行表の集約の欄を未完了にする", () => {
    const { root, asked, command, run, units } = project(["package.json", "src/a.ts"]);
    const reviews = join(root, "tmp/reviews");
    const index = join(reviews, "_index.md");
    const result = join(reviews, `mod_${units()[0]?.[0]}.md`);
    const mark = (): string | undefined => {
      expect(run().status).toBe(0);

      return /_index\.md: (\S)/u.exec(readFileSync(join(reviews, "_progress.md"), "utf8"))?.[1];
    };

    mkdirSync(asked);
    expect(mark()).toBe("✅");

    utimesSync(index, 0, 0);
    command("claude", "exit 1");
    expect(mark()).toBe("⬜");

    command("claude", COMMANDS.claude);
    expect(mark()).toBe("✅");

    rmSync(result);
    command("claude", "exit 1");
    expect(mark()).toBe("⬜");
  });

  it("対象から外れた単位の結果は、残したまま集約に入れない", () => {
    const { root, asked, run, units } = project(["package.json", "src/a/a.ts", "src/b/b.ts"]);
    const [kept, dropped] = units();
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
    const progress = (): string => readFileSync(join(root, "tmp/reviews/_progress.md"), "utf8");
    expect(progress()).toContain("_index.md: ✅");
    rmSync(join(root, "src/b"), { recursive: true });
    expect(run("--no-index").status).toBe(0);
    expect(progress()).toContain("_index.md: ⬜");

    const { prompts, log } = added();

    expect(prompts).toEqual([
      expect.stringContaining("tmp/reviews/_structure/modules.txt を Read"),
    ]);
    expect(prompts.join()).toContain("この一覧に無い mod_*.md は");
    expect(log).toContain("いまのユニットに無い結果 1 件は集約に入れない");
    expect(readFileSync(join(root, "tmp/reviews/_structure/modules.txt"), "utf8")).toBe(
      `${kept?.join("\t")}\n`,
    );
    expect(existsSync(join(root, `tmp/reviews/mod_${dropped?.[0]}.md`))).toBe(true);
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
