import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { CHECKS } from "./static-checks/outcomes";

type Result = { readonly status: number | null; readonly output: string };

function room(): string {
  const path = mkdtempSync(join(tmpdir(), "check-verdicts-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function runTool(
  tool: string,
  env: Readonly<Record<string, string>>,
  cwd = process.cwd(),
): Promise<Result> {
  return new Promise((settle, reject) => {
    const child = spawn(resolve("node_modules/.bin/tsx"), [resolve("scripts", tool)], {
      cwd,
      env: { NODE_ENV: "test", PATH: process.env["PATH"], ...env },
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (status) => settle({ status, output }));
  });
}

describe("static-checks の終了コード", () => {
  const steps = (overrides: Readonly<Record<string, unknown>> = {}): string =>
    JSON.stringify({
      ...Object.fromEntries(CHECKS.map(({ id }) => [id, { outcome: "success", outputs: {} }])),
      ...overrides,
    });
  const check = (input: string, logs: string): Promise<Result> =>
    runTool("static-checks", {
      STEPS: input,
      LOGS: logs,
      GITHUB_STEP_SUMMARY: join(logs, "summary.md"),
    });

  it("全部通っていれば 0 で終え、結論の表を残す", async () => {
    const logs = room();

    expect((await check(steps(), logs)).status).toBe(0);
    expect(readFileSync(join(logs, "summary.md"), "utf8")).not.toBe("");
  });

  it("助言だけの検査が落ちても 0 で終える", async () => {
    const failed = { "deferred-checks": { outcome: "failure", outputs: {} } };

    expect((await check(steps(failed), room())).status).toBe(0);
  });

  it.each(["failure", "skipped"])("必須の検査が %s なら 1 で終える", async (outcome) => {
    const logs = room();
    const result = await check(steps({ typecheck: { outcome, outputs: {} } }), logs);

    expect(result).toEqual({
      status: 1,
      output: expect.stringContaining("通っていない検査: typecheck"),
    });
  });

  it("結論を読めなければ 2 で終える", async () => {
    expect((await check("", room())).status).toBe(2);
  });
});
