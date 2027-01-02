import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

const RECIPES = resolve(import.meta.dirname, "../../..", ".makefiles");
const TRICKY = "a b'\"; touch leaked; `touch leaked`";
const INPUTS = "the-hash-of-the-inputs";
const PASSED = [
  "BRANCH",
  "RUN",
  "VRT_ONLY",
  "E2E_ONLY",
  "VRT_REVIEW_PORT",
  "E2E_REVIEW_PORT",
  "PR",
  "VRT_COMPARE_PORT",
  "VRT_COMPARE_HOST",
  "VRT_COMPARE_WRITE",
  "BASE",
  "NAME",
];

type Call = { readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> };

const UNSET = Object.fromEntries(
  Object.keys(process.env)
    .filter((name) => PASSED.includes(name) || /^(VRT|E2E|BASELINE)_/.test(name))
    .map((name) => [name, undefined]),
);

let room: string;

function standIn(path: string): void {
  writeFileSync(
    path,
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const [args, names] = [process.argv.slice(2), ${JSON.stringify(PASSED)}];
const env = Object.fromEntries(names.map((name) => [name, process.env[name] ?? ""]));
appendFileSync(process.env.CALLS, JSON.stringify({ args, env }) + "\\n");
if (args.includes("gate")) console.log(process.env.GATE ?? "skip");
if (args.includes("inputs")) console.log(${JSON.stringify(INPUTS)});
if (args[0] === "test") process.exit(Number(process.env.TEST_STATUS ?? 0));
`,
  );
  chmodSync(path, 0o755);
}

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "make-values-"));
  for (const directory of [
    "bin",
    "node_modules/.bin",
    "baseline/images",
    "storybook-static/assets",
  ]) {
    mkdirSync(join(room, directory), { recursive: true });
  }
  for (const file of [
    ".gitmodules",
    "baseline/images/a.png",
    "storybook-static/iframe.html",
    "storybook-static/assets/a.js",
  ]) {
    writeFileSync(join(room, file), "");
  }
  writeFileSync(
    join(room, "Makefile"),
    ["testing/vrt.mk", "testing/review.mk", "github/operation/release-branch.mk", "tools/api.mk"]
      .map((path) => `include ${join(RECIPES, path)}\n`)
      .join(""),
  );
  standIn(join(room, "bin/pnpm"));
  standIn(join(room, "bin/gh"));
  standIn(join(room, "node_modules/.bin/playwright"));
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

function make(
  args: readonly string[],
  given: Readonly<Record<string, string>> = {},
): { readonly calls: readonly Call[]; readonly printed: string } {
  const calls = join(room, "calls");
  const printed = execFileSync("make", ["--no-print-directory", ...args], {
    cwd: room,
    env: {
      ...process.env,
      ...UNSET,
      ...given,
      PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
      MAKEFLAGS: "",
      CALLS: calls,
    },
    stdio: "pipe",
    encoding: "utf8",
  });

  return {
    calls: readFileSync(calls, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
    printed,
  };
}

function run(...args: readonly string[]): readonly Call[] {
  return make(args).calls;
}

describe("make から渡す値", () => {
  it.each([
    {
      target: "vrt-review",
      args: ["exec", "tsx", "scripts/verification/review", "vrt"],
      name: "BRANCH",
    },
    {
      target: "vrt-review",
      args: ["exec", "tsx", "scripts/verification/review", "vrt"],
      name: "VRT_ONLY",
    },
    {
      target: "vrt-review",
      args: ["exec", "tsx", "scripts/verification/review", "vrt"],
      name: "VRT_REVIEW_PORT",
    },
    {
      target: "e2e-review",
      args: ["exec", "tsx", "scripts/verification/review", "e2e"],
      name: "RUN",
    },
    {
      target: "e2e-review",
      args: ["exec", "tsx", "scripts/verification/review", "e2e"],
      name: "E2E_ONLY",
    },
    {
      target: "e2e-review",
      args: ["exec", "tsx", "scripts/verification/review", "e2e"],
      name: "E2E_REVIEW_PORT",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/verification/vrt-compare"],
      name: "PR",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/verification/vrt-compare"],
      name: "VRT_COMPARE_PORT",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/verification/vrt-compare"],
      name: "VRT_COMPARE_HOST",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/verification/vrt-compare"],
      name: "VRT_COMPARE_WRITE",
    },
  ])("$target の $name は、引用符や空白があっても 1 つの値のまま届く", ({ target, args, name }) => {
    const calls = run(target, `${name}=${TRICKY}`);

    expect(calls).toEqual([{ args, env: expect.objectContaining({ [name]: TRICKY }) }]);
  });

  it("vrt は VRT_ONLY があれば、省けるかを訊かずに比較する", () => {
    const calls = run("vrt", "VRT_RUN=", `VRT_ONLY=${TRICKY}`);

    expect(calls.some(({ args }) => args.includes("gate"))).toBe(false);
    expect(calls.find(({ args }) => args[0] === "test")).toMatchObject({
      args: ["test", "vrt/stories.spec.ts", "vrt/theme-tokens.spec.ts"],
      env: { VRT_ONLY: TRICKY },
    });
  });

  it.each<{
    readonly how: string;
    readonly args: readonly string[];
    readonly given: Readonly<Record<string, string>>;
  }>([
    { how: "引数", args: ["VRT_FORCE=1"], given: {} },
    { how: "環境変数", args: [], given: { VRT_FORCE: "1" } },
  ])("vrt は $how の VRT_FORCE があれば、省けるかを訊かずに全数を比較し、記録する", (entry) => {
    const { calls } = make(["vrt", "VRT_RUN=", ...entry.args], entry.given);

    expect(calls.some(({ args }) => args.includes("gate"))).toBe(false);
    expect(calls.find(({ args }) => args[0] === "test")?.args).toEqual([
      "test",
      "vrt/stories.spec.ts",
      "vrt/theme-tokens.spec.ts",
    ]);
    expect(readFileSync(join(room, "tmp/vrt/verified-inputs.sha256"), "utf8")).toBe(`${INPUTS}\n`);
  });

  it.each([
    { gate: "run", compared: true },
    { gate: "skip", compared: false },
  ])("vrt が $gate と判定して書いた文を、CI は、比べたかとして読む", ({ gate, compared }) => {
    const { printed } = make(["vrt", "VRT_RUN=", "VRT_SHARD=1/4", `GATE=${gate}`]);
    const { steps } = parse(readFileSync(".github/workflows/vrt.yaml", "utf8")).jobs["vrt-shard"];
    const script: string = steps.find(({ id }: { id?: string }) => id === "vrt").run;
    writeFileSync(join(room, "printed"), printed);
    writeFileSync(join(room, "bin/make"), `#!/bin/sh\ncat "${join(room, "printed")}"\n`, {
      mode: 0o755,
    });

    execFileSync("bash", ["-c", script.replaceAll("/tmp/vrt-full.log", join(room, "full.log"))], {
      cwd: room,
      env: {
        NODE_ENV: "test",
        PATH: `${join(room, "bin")}:/usr/bin:/bin`,
        SHARD: "1",
        SHARDS: "4",
        GITHUB_OUTPUT: join(room, "output"),
      },
      stdio: "pipe",
    });

    const written = readFileSync(join(room, "output"), "utf8").split("\n");
    expect(written).toContain(`gate=${gate}`);
    expect(written.includes("compared=true")).toBe(compared);
  });

  it("vrt の VRT_SHARD は、空白があっても 1 つの引数のまま届く", () => {
    const calls = run("vrt", "VRT_RUN=", "VRT_ONLY=a", `VRT_SHARD=${TRICKY}`);

    expect(calls.find(({ args }) => args[0] === "test")?.args).toEqual([
      "test",
      "vrt/stories.spec.ts",
      "vrt/theme-tokens.spec.ts",
      `--shard=${TRICKY}`,
      "--reporter=list,blob",
    ]);
  });

  it.each([
    { name: "割っていない", shard: [] },
    { name: "1 台目の", shard: ["VRT_SHARD=1/2"] },
  ])("比較を省く$name vrt は、対応の検査だけを走らせる", ({ shard }) => {
    const calls = run("vrt", "VRT_RUN=", ...shard);

    expect(calls.filter(({ args }) => args[0] === "test").map(({ args }) => args)).toEqual([
      ["test", "vrt/stories.spec.ts", "--grep", "@baselines"],
    ]);
  });

  it.each([
    {
      target: "base-merge",
      name: "BASE",
      args: [
        "--config.verify-deps-before-run=false",
        "exec",
        "tsx",
        "scripts/base-merge",
        `--base=${TRICKY}`,
      ],
    },
    {
      target: "api-fetch",
      name: "NAME",
      args: ["exec", "tsx", "scripts/openapi/fetch-api.ts", TRICKY],
    },
  ])(
    "$target の $name は、引用符や空白があっても 1 つの引数のまま届く",
    ({ target, name, args }) => {
      expect(run(target, `${name}=${TRICKY}`).map((call) => call.args)).toEqual([args]);
      expect(existsSync(join(room, "leaked"))).toBe(false);
    },
  );

  it.each([
    { target: "base-merge", last: "scripts/base-merge" },
    { target: "api-fetch", last: "scripts/openapi/fetch-api.ts" },
  ])("$target は、値を渡さなければ引数を足さない", ({ target, last }) => {
    expect(run(target).map(({ args }) => args.at(-1))).toEqual([last]);
  });

  describe.each(["vrt", "a11y"])("%s が通った入力の記録", (target) => {
    const recorded = (...args: readonly string[]) => {
      let passed = true;

      try {
        run(target, "VRT_RUN=", ...args);
      } catch {
        passed = false;
      }

      return {
        passed,
        written: existsSync(join(room, "tmp", target, "verified-inputs.sha256")),
      };
    };

    it("全数を検査して通れば、記録する", () => {
      expect(recorded("GATE=run")).toEqual({ passed: true, written: true });
    });

    it.each([
      ["VRT_ONLY で絞った", ["GATE=run", "VRT_ONLY=a"]],
      ["VRT_ARGS を付けた", ["GATE=run", "VRT_ARGS=--grep Button"]],
      ["検査を省いた", ["GATE=skip"]],
    ])("%s実行は、通っても記録しない", (_, args) => {
      expect(recorded(...args)).toEqual({ passed: true, written: false });
    });

    it("検査が落ちれば、make も落ち、記録しない", () => {
      expect(recorded("GATE=run", "TEST_STATUS=1")).toEqual({ passed: false, written: false });
    });

    it("CI が呼ぶ入口は、記録だけを書く", () => {
      const calls = run(`${target}-record-verified`);

      expect(calls.map(({ args }) => args)).toEqual([["exec", "tsx", "scripts/vrt", "inputs"]]);
      expect(existsSync(join(room, "tmp", target, "verified-inputs.sha256"))).toBe(true);
    });
  });

  it("割った vrt は、比較が通っても自分では記録しない", () => {
    const calls = run("vrt", "VRT_RUN=", "VRT_SHARD=1/2", "GATE=run");

    expect(calls.some(({ args }) => args[0] === "test")).toBe(true);
    expect(existsSync(join(room, "tmp/vrt/verified-inputs.sha256"))).toBe(false);
  });

  it("a11y は VRT_ONLY があれば、省けるかを訊かずに検査する", () => {
    const calls = run("a11y", "VRT_RUN=", "VRT_ONLY=a");

    expect(calls.some(({ args }) => args.includes("gate"))).toBe(false);
    expect(calls.find(({ args }) => args[0] === "test")?.args).toEqual([
      "test",
      "vrt/a11y.spec.ts",
    ]);
  });

  it("比較を省く 2 台目の vrt は、Playwright を呼ばない", () => {
    const calls = run("vrt", "VRT_RUN=", "VRT_SHARD=2/2");

    expect(calls.some(({ args }) => args.includes("gate"))).toBe(true);
    expect(calls.filter(({ args }) => args[0] === "test")).toEqual([]);
  });
});
