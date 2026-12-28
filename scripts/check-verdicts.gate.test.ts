import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
  { cwd = process.cwd(), args = [] }: { cwd?: string; args?: readonly string[] } = {},
): Promise<Result> {
  return new Promise((settle, reject) => {
    const child = spawn(resolve("node_modules/.bin/tsx"), [resolve("scripts", tool), ...args], {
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
      ...Object.fromEntries(
        CHECKS.static.map(({ id }) => [id, { outcome: "success", outputs: {} }]),
      ),
      ...overrides,
    });
  const check = (
    input: string,
    logs: string,
    args: readonly string[] = ["static"],
  ): Promise<Result> =>
    runTool(
      "static-checks",
      { STEPS: input, LOGS: logs, GITHUB_STEP_SUMMARY: join(logs, "summary.md") },
      { args },
    );

  it("全部通っていれば 0 で終え、投稿する本文を残す", async () => {
    const logs = room();

    expect((await check(steps(), logs)).status).toBe(0);
    expect(existsSync(join(logs, "report.md"))).toBe(true);
    expect(readFileSync(join(logs, "summary.md"), "utf8")).not.toBe("");
  });

  it("助言だけの検査が落ちても 0 で終える", async () => {
    const failed = { "deferred-checks": { outcome: "failure", outputs: {} } };

    expect((await check(steps(failed), room())).status).toBe(0);
  });

  it.each(["failure", "skipped"])("必須の検査が %s なら 1 で終え、本文も残す", async (outcome) => {
    const logs = room();
    const result = await check(steps({ typecheck: { outcome, outputs: {} } }), logs);

    expect(result).toEqual({
      status: 1,
      output: expect.stringContaining("通っていない検査: typecheck"),
    });
    expect(existsSync(join(logs, "report.md"))).toBe(true);
  });

  it("結論を読めなければ 2 で終える", async () => {
    expect((await check("", room())).status).toBe(2);
  });

  it.each([{ args: [] }, { args: ["report"] }])(
    "検査の一覧を持つ job を渡さなければ 2 で終える: $args",
    async ({ args }) => {
      expect((await check(steps(), room(), args)).status).toBe(2);
    },
  );

  it("渡した job の検査で照合する", async () => {
    const result = await check(steps(), room(), ["app-build"]);

    expect(result.output).toContain("通っていない検査: build、render-mode、bundle-budget、smoke");
  });
});

describe("ci-gate の終了コード", () => {
  const run = (id: number, conclusion: string | null): Readonly<Record<string, unknown>> => ({
    id,
    workflow_id: id,
    run_number: 1,
    created_at: "2026-01-01T00:00:00Z",
    name: `workflow ${id}`,
    path: `.github/workflows/w${id}.yaml`,
    status: conclusion === null ? "in_progress" : "completed",
    conclusion,
    pull_requests: [{ number: 42 }],
  });

  const LISTING =
    "/repos/owner/name/actions/runs?head_sha=abc&event=pull_request&per_page=100&page=1";
  const NEWER =
    "/repos/owner/name/actions/workflows/1/runs?branch=feature%2Fx&event=pull_request&per_page=100";

  async function gate(
    result: string,
    conclusion: string,
  ): Promise<Result & { readonly urls: readonly string[] }> {
    const answers = new Map([
      [LISTING, [run(1, null), run(2, conclusion)]],
      [NEWER, [run(1, null)]],
    ]);
    const urls: string[] = [];
    const server = createServer(({ url = "" }, response) => {
      urls.push(url);
      const runs = answers.get(url);
      response.statusCode = runs === undefined ? 404 : 200;
      response.end(JSON.stringify({ total_count: runs?.length, workflow_runs: runs }));
    });
    await new Promise<void>((ready) => {
      server.listen(0, "127.0.0.1", ready);
    });
    onTestFinished(() => {
      server.close();
    });
    const { port } = server.address() as AddressInfo;

    const finished = await runTool("ci-gate", {
      GITHUB_API_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPOSITORY: "owner/name",
      GITHUB_RUN_ID: "1",
      GH_TOKEN: "unused",
      PR_NUMBER: "42",
      HEAD_SHA: "abc",
      HEAD_BRANCH: "feature/x",
      NEEDS: JSON.stringify({ static: { result } }),
    });
    return { ...finished, urls };
  }

  it("全部通っていれば 0 で終える", { timeout: 30_000 }, async () => {
    expect(await gate("success", "success")).toEqual({
      status: 0,
      output: expect.stringContaining("ほかの workflow 1 件は通っています"),
      urls: [LISTING, NEWER, LISTING],
    });
  });

  it("待った job が落ちていれば 1 で終える", async () => {
    expect(await gate("failure", "success")).toEqual({
      status: 1,
      output: expect.stringContaining("通っていない job: static（failure）"),
      urls: [],
    });
  });

  it("ほかの workflow が落ちていれば 1 で終える", async () => {
    expect(await gate("success", "failure")).toEqual({
      status: 1,
      output: expect.stringContaining("通っていない workflow: workflow 2（failure）"),
      urls: [LISTING],
    });
  });

  it("対象を渡されなければ 2 で終える", async () => {
    expect((await runTool("ci-gate", {})).status).toBe(2);
  });
});

describe("required-check-lint の終了コード", () => {
  function tree(needs: string): string {
    const root = room();
    for (const path of [".github/workflows", ".github/settings/rulesets"]) {
      cpSync(path, join(root, path), { recursive: true });
    }
    const gate = `    name: ci-gate\n    needs: ${needs}\n`;
    rmSync(join(root, ".github/workflows/ci.yaml"));
    writeFileSync(
      join(root, ".github/workflows/zz-gate.yaml"),
      `on:\n  pull_request:\njobs:\n  first: {}\n  second:\n    name: Second\n  gate:\n${gate}`,
    );
    return root;
  }

  it("gate が全部の job を待っていれば 0 で終える", async () => {
    expect(
      (await runTool("required-check-lint", {}, { cwd: tree("[first, second]") })).status,
    ).toBe(0);
  });

  it("gate が待ち漏らしていれば、その job を挙げて 1 で終える", async () => {
    expect(await runTool("required-check-lint", {}, { cwd: tree("[first]") })).toEqual({
      status: 1,
      output: expect.stringContaining("second"),
    });
  });
});
