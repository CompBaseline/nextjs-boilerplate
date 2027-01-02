import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { readonly id?: string; readonly if?: string; readonly run?: string };

const WORKFLOW = resolve(import.meta.dirname, "../../..", ".github/workflows/a11y.yaml");

const steps: readonly Step[] = parse(readFileSync(WORKFLOW, "utf8")).jobs.a11y.steps;

let room: string;

beforeEach(() => {
  room = mkdtempSync(join(tmpdir(), "a11y-record-"));
});

afterEach(() => {
  rmSync(room, { recursive: true });
});

function check(marker: string, status: number): Record<string, string> {
  const output = join(room, "output");

  writeFileSync(output, "");
  writeFileSync(
    join(room, "make"),
    `#!/bin/bash\necho "$*" > '${join(room, "asked")}'\necho '${marker}'\nexit ${status}\n`,
    {
      mode: 0o755,
    },
  );
  const script = steps.find(({ id }) => id === "a11y")?.run ?? "exit 99";
  const { status: code } = spawnSync(
    "bash",
    ["-e", "-c", script.replaceAll("/tmp/a11y-full.log", join(room, "log"))],
    { env: { ...process.env, PATH: `${room}:${process.env["PATH"]}`, GITHUB_OUTPUT: output } },
  );

  expect(code).toBe(0);

  return Object.fromEntries(
    readFileSync(output, "utf8")
      .trim()
      .split("\n")
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

describe("CI の a11y が通った入力の記録", () => {
  it("検査が走って通ったときだけ、走ったと答える", () => {
    expect(check("vrt-gate: run", 0)).toMatchObject({ status: "success", ran: "true" });
  });

  it("対象を狭める引数を渡さない", () => {
    check("vrt-gate: run", 0);

    expect(readFileSync(join(room, "asked"), "utf8")).toBe("a11y VRT_ARGS=--workers=100%\n");
  });

  it("走ったかをログから読めない緑は、走ったと答えない", () => {
    const outputs = check("", 0);

    expect(outputs).toMatchObject({ status: "success" });
    expect(outputs).not.toHaveProperty("ran");
  });

  it("検査を省いた緑は、走ったと答えない", () => {
    const outputs = check("vrt-gate: skip", 0);

    expect(outputs).toMatchObject({ status: "success" });
    expect(outputs).not.toHaveProperty("ran");
  });

  it("検査が落ちたら、走ったと答えない", () => {
    const outputs = check("vrt-gate: run", 2);

    expect(outputs).toMatchObject({ status: "failure" });
    expect(outputs).not.toHaveProperty("ran");
  });

  it("記録を書くのは、走って通ったと答えた後の 1 か所だけ", () => {
    const recording = steps.filter(({ run }) => run?.includes("a11y-record-verified"));

    expect(recording).toEqual([
      expect.objectContaining({
        if: "steps.a11y.outputs.status == 'success' && steps.a11y.outputs.ran == 'true'",
        run: "make a11y-record-verified",
      }),
    ]);
  });
});
