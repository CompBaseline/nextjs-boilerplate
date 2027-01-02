import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { CHECKS } from "../static-checks/outcomes";

type Result = { readonly status: number | null; readonly output: string };

function room(): string {
  const path = mkdtempSync(join(tmpdir(), "check-verdicts-"));
  onTestFinished(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

function runTool(
  tool: string,
  env: Readonly<Record<string, string>>,
  { cwd, args = [] }: { cwd?: string; args?: readonly string[] } = {},
): Promise<Result> {
  return runScript([resolve("node_modules/.bin/tsx"), resolve("scripts", tool), ...args], env, cwd);
}

function runScript(
  [command, ...args]: readonly [string, ...string[]],
  env: Readonly<Record<string, string>>,
  cwd = process.cwd(),
): Promise<Result> {
  return new Promise((settle, reject) => {
    const child = spawn(command, args, {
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
      "verification/static-checks",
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
    run_attempt: 1,
    check_suite_id: id,
    event: "pull_request",
    created_at: "2026-01-01T00:00:00Z",
    name: `workflow ${id}`,
    path: `.github/workflows/w${id}.yaml`,
    status: conclusion === null ? "in_progress" : "completed",
    conclusion,
    pull_requests: [{ number: 42 }],
  });

  const LISTING = "/repos/owner/name/actions/runs?head_sha=abc&per_page=100&page=1";
  const NEWER =
    "/repos/owner/name/actions/workflows/1/runs?branch=feature%2Fx&event=pull_request&per_page=100";

  const SUITES = "/repos/owner/name/commits/abc/check-suites?per_page=100&page=1";
  const LABELS = "/repos/owner/name/issues/42/labels?per_page=100";
  const EVENTS = "/repos/owner/name/issues/42/events?per_page=100&page=1";

  const page = (...runs: Readonly<Record<string, unknown>>[]): unknown => ({
    total_count: runs.length,
    workflow_runs: runs,
  });

  const suites = (...runs: Readonly<Record<string, unknown>>[]): unknown => ({
    total_count: runs.length,
    check_suites: runs.map((entry) => ({ ...entry, app: { slug: "github-actions" } })),
  });

  const gate = (result: string, conclusion: string): Promise<Served> =>
    serve(
      new Map([
        [LISTING, page(run(1, null), run(2, conclusion))],
        [SUITES, suites(run(1, null), run(2, conclusion))],
        [NEWER, page(run(1, null))],
      ]),
      { NEEDS: JSON.stringify({ static: { result } }) },
    );

  const labelGate = (conclusion: string): Promise<Served> =>
    serve(
      new Map<string, unknown>([
        [LABELS, [{ name: "run-a11y" }]],
        [
          EVENTS,
          [
            {
              event: "labeled",
              label: { name: "run-a11y" },
              created_at: "2026-01-01T00:00:00Z",
            },
          ],
        ],
        [
          LISTING,
          page(run(1, null), {
            ...run(2, conclusion),
            path: ".github/workflows/a11y.yaml",
          }),
        ],
        [SUITES, suites(run(1, null), run(2, conclusion))],
      ]),
      {},
      ["--labels"],
    );

  type Served = Result & { readonly urls: readonly string[] };

  async function serve(
    answers: ReadonlyMap<string, unknown>,
    env: Readonly<Record<string, string>>,
    args: readonly string[] = [],
  ): Promise<Served> {
    const urls: string[] = [];
    const server = createServer(({ url = "" }, response) => {
      urls.push(url);
      const answer = answers.get(url);
      response.statusCode = answer === undefined ? 404 : 200;
      response.end(JSON.stringify(answer ?? {}));
    });
    await new Promise<void>((ready) => {
      server.listen(0, "127.0.0.1", ready);
    });
    onTestFinished(() => {
      server.close();
    });
    const { port } = server.address() as AddressInfo;

    const finished = await runScript([process.execPath, "scripts/ci-gate/index.ts", ...args], {
      GITHUB_API_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPOSITORY: "owner/name",
      GITHUB_RUN_ID: "1",
      GH_TOKEN: "unused",
      PR_NUMBER: "42",
      HEAD_SHA: "abc",
      HEAD_BRANCH: "feature/x",
      ...env,
    });
    return { ...finished, urls };
  }

  it("全部通っていれば 0 で終える", { timeout: 30_000 }, async () => {
    expect(await gate("success", "success")).toEqual({
      status: 0,
      output: expect.stringContaining("ほかの workflow 1 件は通っています"),
      urls: [LISTING, SUITES, NEWER, LISTING, SUITES],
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
      output: expect.stringContaining("通っていない workflow: workflow 2 #1（failure）"),
      urls: [LISTING],
    });
  });

  it("対象を渡されなければ 2 で終える", async () => {
    expect((await runTool("ci-gate", {})).status).toBe(2);
  });

  it("ラベルの計測が通っていれば、needs を渡されなくても 0 で終える", {
    timeout: 30_000,
  }, async () => {
    expect(await labelGate("success")).toEqual({
      status: 0,
      output: expect.stringContaining("頼まれた計測は通っています: run-a11y"),
      urls: [LABELS, EVENTS, LISTING, SUITES, LABELS, EVENTS, LISTING, SUITES],
    });
  });

  it("ラベルの計測が落ちていれば 1 で終える", async () => {
    expect(await labelGate("failure")).toEqual({
      status: 1,
      output: expect.stringContaining("通っていない計測: workflow 2 #1（failure）"),
      urls: [LABELS, EVENTS, LISTING],
    });
  });

  it("一覧を読むだけの起動は、落ちた workflow があっても 0 で終える", async () => {
    const answers = new Map([
      [LISTING, page(run(1, null), run(2, "failure"))],
      [SUITES, suites(run(1, null), run(2, "failure"))],
    ]);

    expect(await serve(answers, {}, ["--once"])).toEqual({
      status: 0,
      output: expect.stringContaining("同じ head の実行 2 件と check suite 2 件を読めました"),
      urls: [LISTING, SUITES],
    });
  });

  it("一覧を読むだけの起動も、読めなければ 2 で終える", async () => {
    expect(await serve(new Map(), {}, ["--once"])).toMatchObject({
      status: 2,
      output: expect.stringContaining("GitHub が 404 を返しました"),
    });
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
      (await runTool("verification/required-check-lint", {}, { cwd: tree("[first, second]") }))
        .status,
    ).toBe(0);
  });

  it("gate が待ち漏らしていれば、その job を挙げて 1 で終える", async () => {
    expect(await runTool("verification/required-check-lint", {}, { cwd: tree("[first]") })).toEqual(
      {
        status: 1,
        output: expect.stringContaining("second"),
      },
    );
  });
});
