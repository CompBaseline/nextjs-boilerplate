import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const RECIPES = resolve(import.meta.dirname, "..", ".makefiles/testing");
const TRICKY = "a b'\"; touch leaked; `touch leaked`";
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
if (args.includes("gate")) console.log("skip");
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
    `include ${join(RECIPES, "vrt.mk")}\ninclude ${join(RECIPES, "review.mk")}\n`,
  );
  standIn(join(room, "bin/pnpm"));
  standIn(join(room, "node_modules/.bin/playwright"));
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

function run(...args: readonly string[]): readonly Call[] {
  const calls = join(room, "calls");
  execFileSync("make", ["--no-print-directory", ...args], {
    cwd: room,
    env: {
      ...process.env,
      ...UNSET,
      PATH: `${join(room, "bin")}:${process.env["PATH"]}`,
      MAKEFLAGS: "",
      CALLS: calls,
    },
    stdio: "pipe",
  });

  return readFileSync(calls, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

describe("make から渡す値", () => {
  it.each([
    { target: "vrt-review", args: ["exec", "tsx", "scripts/review", "vrt"], name: "BRANCH" },
    { target: "vrt-review", args: ["exec", "tsx", "scripts/review", "vrt"], name: "VRT_ONLY" },
    {
      target: "vrt-review",
      args: ["exec", "tsx", "scripts/review", "vrt"],
      name: "VRT_REVIEW_PORT",
    },
    { target: "e2e-review", args: ["exec", "tsx", "scripts/review", "e2e"], name: "RUN" },
    { target: "e2e-review", args: ["exec", "tsx", "scripts/review", "e2e"], name: "E2E_ONLY" },
    {
      target: "e2e-review",
      args: ["exec", "tsx", "scripts/review", "e2e"],
      name: "E2E_REVIEW_PORT",
    },
    { target: "vrt-compare", args: ["exec", "tsx", "scripts/vrt-compare"], name: "PR" },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/vrt-compare"],
      name: "VRT_COMPARE_PORT",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/vrt-compare"],
      name: "VRT_COMPARE_HOST",
    },
    {
      target: "vrt-compare",
      args: ["exec", "tsx", "scripts/vrt-compare"],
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

  it("比較を省く 2 台目の vrt は、Playwright を呼ばない", () => {
    const calls = run("vrt", "VRT_RUN=", "VRT_SHARD=2/2");

    expect(calls.some(({ args }) => args.includes("gate"))).toBe(true);
    expect(calls.filter(({ args }) => args[0] === "test")).toEqual([]);
  });
});
