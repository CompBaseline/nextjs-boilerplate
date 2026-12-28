import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly run?: string;
  readonly env?: Record<string, string>;
};

function steps(workflow: string, job: string): readonly Step[] {
  return parse(readFileSync(`.github/workflows/${workflow}.yaml`, "utf8")).jobs[job].steps;
}

const gate = steps("baseline-retake", "retake").find(({ id }) => id === "gate");

const red = (name: string, id: number, at = "2026-12-28T00:00:00Z", conclusion = "failure") => ({
  name,
  id,
  conclusion,
  started_at: at,
});

function decide(checks: readonly object[], jobs: Record<string, Record<string, string>> = {}) {
  const room = mkdtempSync(join(tmpdir(), "baseline-retake-"));
  onTestFinished(() => rmSync(room, { recursive: true, force: true }));
  const answers = {
    "commits/abc/check-runs": [{ check_runs: checks }],
    ...Object.fromEntries(
      Object.entries(jobs).map(([id, results]) => [
        `actions/jobs/${id}`,
        { steps: Object.entries(results).map(([name, conclusion]) => ({ name, conclusion })) },
      ]),
    ),
  };
  writeFileSync(
    join(room, "gh"),
    `#!${process.execPath}
const url = process.argv.find((arg) => arg.startsWith("repos/"));
const found = Object.entries(${JSON.stringify(answers)}).find(([part]) => url.replace(/\\?.*/, "").endsWith(part));
if (!found) process.exit(1);
console.log(JSON.stringify(found[1]));
`,
  );
  chmodSync(join(room, "gh"), 0o755);
  const output = join(room, "output");
  writeFileSync(output, "");
  const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", gate?.run ?? "exit 99"], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${room}:${process.env["PATH"]}`,
      GITHUB_REPOSITORY: "owner/name",
      GITHUB_OUTPUT: output,
      HEAD_SHA: "abc",
      STORIES: "true",
      DECIDES_PIXELS: gate?.env?.["DECIDES_PIXELS"],
    },
  });

  return { status, output: readFileSync(output, "utf8").trim().split("\n") };
}

const GO = { status: 0, output: ["deferred=false"] };
const wait = (names: string) => ({ status: 0, output: ["deferred=true", `failed=${names}`] });

describe("baseline-retake が撮り直しを待つ条件", () => {
  it("絵を動かす検査が落ちていれば待つ", () => {
    expect(decide([red("typecheck", 1), red("lint", 2), red("baseline-approval", 3)])).toEqual(
      wait("lint, typecheck"),
    );
  });

  it("後の試行が通っていれば待たない", () => {
    const later = red("lint", 2, "2026-12-28T01:00:00Z", "success");
    expect(decide([red("lint", 1), later])).toEqual(GO);
  });

  it.each([
    ["build が落ちている", { Build: "failure", "Render mode": "skipped" }],
    ["準備が落ちて build が走っていない", { Build: "skipped", "Render mode": "skipped" }],
    ["描画モードの検査が落ちている", { Build: "success", "Render mode": "failure" }],
  ])("app-build で%sなら待つ", (_name, results) => {
    expect(decide([red("app-build", 7)], { 7: results })).toEqual(wait("app-build"));
  });

  it("app-build で落ちたのが絵に関わらない検査だけなら待たない", () => {
    const results = { Build: "success", "Render mode": "success", "Bundle budget": "failure" };
    expect(decide([red("app-build", 7)], { 7: results })).toEqual(GO);
    expect(decide([red("app-build", 7), red("lint", 1)], { 7: results })).toEqual(wait("lint"));
  });

  it("app-build の step を読めなければ、撮り直さずに落ちる", () => {
    expect(decide([red("app-build", 7)])).toEqual({ status: 1, output: [""] });
  });

  it("時間切れも、落ちたものとして数える", () => {
    const at = "2026-12-28T00:00:00Z";
    expect(decide([red("lint", 1, at, "timed_out")])).toEqual(wait("lint"));
  });

  it("名指しする step が app-build に 1 つずつある", () => {
    const names = steps("ci", "app-build").map(({ name }) => name);
    expect(names.filter((name) => name === "Build" || name === "Render mode")).toEqual([
      "Build",
      "Render mode",
    ]);
  });
});
