import { describe, expect, it } from "vitest";

import type { FinishedJob } from "../../lib/finished-jobs";
import { INHERITED } from "./checks";
import { absencesIn, connect, readCommit, readKind, readRunJobs, readTip } from "./github";

const HEAD = "a".repeat(40);
const PARENT = "b".repeat(40);
const TIP = "c".repeat(40);

const COMMIT = {
  sha: HEAD,
  parents: [{ sha: PARENT }],
  files: [{ filename: "baseline/images", status: "modified" }],
};

const job = (name: string, over: object = {}) => ({
  name,
  status: "completed",
  conclusion: "success",
  steps: [],
  ...over,
});
const page = (...jobs: readonly object[]) => ({
  total_count: jobs.length,
  jobs: jobs.map((each, index) => ({ id: index + 1, ...each })),
});

describe("connect", () => {
  it("リポジトリの下の宛先を読む", async () => {
    const asked: string[] = [];
    const source = connect(
      {
        json: async ([endpoint = ""]) => {
          asked.push(endpoint);
          if (endpoint.includes("/compare/")) return { behind_by: 2 };
          if (endpoint.includes("/contents/")) return { path: "a/b", type: "submodule" };
          if (endpoint.includes("/status?")) return { total_count: 0, statuses: [] };
          return endpoint.includes("/git/ref/")
            ? { ref: "refs/heads/release/v1#0", object: { sha: TIP } }
            : COMMIT;
        },
        pages: async (endpoint) => {
          asked.push(endpoint);
          return [
            endpoint.includes("/jobs")
              ? page(job("static"))
              : endpoint.includes("/check-suites")
                ? { total_count: 0, check_suites: [] }
                : endpoint.includes("/check-runs")
                  ? { total_count: 0, check_runs: [] }
                  : { total_count: 0, workflow_runs: [] },
          ];
        },
      },
      "repos/o/r",
    );

    expect((await source.commit(HEAD)).parents).toEqual([PARENT]);
    expect(await source.kind("a/b", HEAD)).toBe("submodule");
    expect(await source.tip("release/v1#0")).toBe(TIP);
    expect(await source.behind(TIP, PARENT)).toBe(2);
    expect(await source.runs(PARENT)).toEqual([]);
    expect((await source.jobs(5, 2)).states).toEqual([{ name: "static", state: "passed" }]);
    expect(asked).toEqual([
      `repos/o/r/commits/${HEAD}`,
      `repos/o/r/contents/a/b?ref=${HEAD}`,
      "repos/o/r/git/ref/heads/release/v1%230",
      `repos/o/r/compare/${TIP}...${PARENT}?per_page=1`,
      `repos/o/r/actions/runs?head_sha=${PARENT}`,
      `repos/o/r/commits/${PARENT}/check-suites?app_id=15368`,
      `repos/o/r/commits/${PARENT}/check-runs?filter=latest`,
      `repos/o/r/commits/${PARENT}/status?per_page=100`,
      "repos/o/r/actions/runs/5/attempts/2/jobs?exclude_pull_requests=true",
    ]);
  });

  it.each([
    [
      "未完了の外部検査",
      [{ id: 1, status: "in_progress", conclusion: null, app: { slug: "external" } }],
      [],
    ],
    ["失敗の commit status", [], [{ state: "failure" }]],
    [
      "新しい走査の指摘",
      [
        {
          id: 1,
          status: "completed",
          conclusion: "success",
          app: { slug: "github-advanced-security" },
          output: { annotations_count: 1 },
        },
      ],
      [],
    ],
    [
      "結果を処理できていない走査",
      [
        {
          id: 1,
          status: "completed",
          conclusion: "neutral",
          app: { slug: "github-advanced-security" },
          output: { annotations_count: 0 },
        },
      ],
      [],
    ],
  ])("%sがあれば実行一覧を断る", async (_, checkRuns, statuses) => {
    const source = connect(
      {
        json: async () => ({ total_count: statuses.length, statuses }),
        pages: async (endpoint) => {
          if (endpoint.includes("/check-runs")) {
            return [{ total_count: checkRuns.length, check_runs: checkRuns }];
          }
          if (endpoint.includes("/check-suites")) return [{ total_count: 0, check_suites: [] }];
          return [{ total_count: 0, workflow_runs: [] }];
        },
      },
      "repos/o/r",
    );

    await expect(source.runs(PARENT)).rejects.toThrow("外部検査や commit status が揃っていません");
  });

  it("飛ばされた走査に指摘が無く、commit status が緑なら外部検査を通す", async () => {
    const source = connect(
      {
        json: async () => ({ total_count: 1, statuses: [{ state: "success" }] }),
        pages: async () => [
          {
            total_count: 1,
            check_runs: [
              {
                id: 1,
                status: "completed",
                conclusion: "skipped",
                app: { slug: "github-advanced-security" },
                output: { annotations_count: 0 },
              },
            ],
          },
        ],
      },
      "repos/o/r",
    );

    await expect(source.verifyExternal(PARENT)).resolves.toBeUndefined();
  });

  it("実行一覧の総数が合っていても、対応する実行が無い check suite があれば断る", async () => {
    const source = connect(
      {
        json: async () => ({}),
        pages: async (endpoint) =>
          endpoint.includes("/check-suites")
            ? [
                {
                  total_count: 1,
                  check_suites: [
                    {
                      id: 1,
                      status: "completed",
                      conclusion: "failure",
                      app: { slug: "github-actions" },
                    },
                  ],
                },
              ]
            : [{ total_count: 0, workflow_runs: [] }],
      },
      "repos/o/r",
    );

    await expect(source.runs(PARENT)).rejects.toThrow("実行一覧と check suite が一致しません");
  });

  it("実行と check suite の ID が同じでも、結論が違えば断る", async () => {
    const source = connect(
      {
        json: async () => ({ total_count: 0, statuses: [] }),
        pages: async (endpoint) => {
          if (endpoint.includes("/check-suites")) {
            return [
              {
                total_count: 1,
                check_suites: [
                  {
                    id: 27,
                    status: "completed",
                    conclusion: "failure",
                    app: { slug: "github-actions" },
                  },
                ],
              },
            ];
          }
          if (endpoint.includes("/check-runs")) return [{ total_count: 0, check_runs: [] }];
          return [
            {
              total_count: 1,
              workflow_runs: [
                {
                  id: 11,
                  run_attempt: 1,
                  workflow_id: 21,
                  run_number: 1,
                  check_suite_id: 27,
                  event: "pull_request",
                  created_at: "2026-01-01T00:00:00Z",
                  path: ".github/workflows/ci.yaml",
                  head_sha: PARENT,
                  status: "completed",
                  conclusion: "success",
                  pull_requests: [{ number: 7 }],
                },
              ],
            },
          ];
        },
      },
      "repos/o/r",
    );

    await expect(source.runs(PARENT)).rejects.toThrow("実行一覧と check suite が一致しません");
  });
});

describe("readCommit", () => {
  // ----- 正常系 -----
  it("親と、変えたファイルを読む", () => {
    expect(readCommit(COMMIT, HEAD)).toEqual({
      parents: [PARENT],
      files: [{ path: "baseline/images", status: "modified" }],
    });
  });

  // ----- 異常系 -----
  it.each([
    ["ほかの commit", { ...COMMIT, sha: TIP }],
    ["親の一覧が無い答え", { ...COMMIT, parents: undefined }],
    ["ファイルの一覧が無い答え", { ...COMMIT, files: undefined }],
  ])("%sは読まない", (_, answer) => {
    expect(() => readCommit(answer, HEAD)).toThrow();
  });
});

describe("readKind", () => {
  // ----- 正常系 -----
  it("物の種類を読む", () => {
    expect(readKind({ path: "a/b", type: "file" }, "a/b")).toBe("file");
  });

  // ----- 異常系 -----
  it.each([
    ["ほかのパス", { path: "a/c", type: "submodule" }],
    ["ディレクトリの中身の一覧", [{ path: "a/b", type: "submodule" }]],
    ["種類の無い答え", { path: "a/b" }],
  ])("%sは読まない", (_, answer) => {
    expect(() => readKind(answer, "a/b")).toThrow();
  });
});

describe("readTip", () => {
  // ----- 正常系 -----
  it("ブランチの先頭を読む", () => {
    expect(readTip({ ref: "refs/heads/develop", object: { sha: TIP } }, "develop")).toBe(TIP);
  });

  // ----- 異常系 -----
  it("ほかのブランチの答えは読まない", () => {
    expect(() => readTip({ ref: "refs/heads/develop-2", object: { sha: TIP } }, "develop")).toThrow(
      "頼んでいないブランチです",
    );
  });
});

describe("readRunJobs", () => {
  // ----- 正常系 -----
  it("成功したかと、状態を読む。同じ名前の job も落とさない", () => {
    const read = readRunJobs([page(job("a"), job("a", { conclusion: "failure" }))]);

    expect(read.finished.map(({ name, succeeded }) => [name, succeeded])).toEqual([
      ["a", true],
      ["a", false],
    ]);
    expect(read.states).toEqual([
      { name: "a", state: "passed" },
      { name: "a", state: "failed" },
    ]);
  });

  // ----- 異常系 -----
  it("知らない結論があれば断る", () => {
    expect(() => readRunJobs([page(job("a", { conclusion: "odd" }))])).toThrow();
  });
});

describe("absencesIn", () => {
  const done = (name: string, ...steps: readonly string[]): FinishedJob => ({
    name,
    succeeded: true,
    steps: steps.map((step) => ({ name: step, succeeded: true })),
  });
  const unfinished = (name: string, step: string): FinishedJob => ({
    name,
    succeeded: true,
    steps: [{ name: step, succeeded: false }],
  });
  const ran = INHERITED.filter(({ id }) => id !== "test").map(({ verdict }) => done(verdict));
  const skipped: FinishedJob = { name: "test", succeeded: false, steps: [] };

  // ----- 理由のある検査 -----
  it("全部の検査が通っていれば、どちらも空にする", () => {
    expect(absencesIn([...ran, done("test / test")])).toEqual({ inherited: [], unexplained: [] });
  });

  it("差分が届かないと書いてある検査は、どちらにも入れない", () => {
    expect(absencesIn([...ran, skipped, done("static", "Leave out test")])).toEqual({
      inherited: [],
      unexplained: [],
    });
  });

  it("引き継いだと書いてある検査を挙げる", () => {
    expect(absencesIn([...ran, skipped, done("inherit", "Inherit test")])).toEqual({
      inherited: ["test"],
      unexplained: [],
    });
  });

  // ----- 理由の無い検査 -----
  it.each([
    ["何も書いていない", [skipped]],
    ["job が一覧に無い", []],
    ["書く step が降りた", [skipped, unfinished("inherit", "Inherit test")]],
    ["対象外と書く step が降りた", [skipped, unfinished("static", "Leave out test")]],
    ["ほかの検査の理由しか無い", [skipped, done("inherit", "Inherit dast")]],
    ["理由が、違う job に書いてある", [skipped, done("report", "Inherit test")]],
  ])("%s検査は、理由が無いと挙げる", (_, jobs) => {
    expect(absencesIn([...ran, ...jobs])).toEqual({ inherited: [], unexplained: ["test"] });
  });

  it("対象外にならない検査は、対象外と書いてあっても、理由が無いと挙げる", () => {
    const never = INHERITED.filter(({ canBeOutOfScope }) => !canBeOutOfScope).map(({ id }) => id);
    const others = INHERITED.filter(({ canBeOutOfScope }) => canBeOutOfScope);
    const jobs = [
      ...others.map(({ verdict }) => done(verdict)),
      done("static", ...never.map((id) => `Leave out ${id}`)),
    ];

    expect(never).toContain("app-build");
    expect(absencesIn(jobs)).toEqual({ inherited: [], unexplained: never });
  });

  it("job が 1 つも無ければ、全部の検査に理由が無い", () => {
    expect(absencesIn([]).unexplained).toEqual(INHERITED.map(({ id }) => id));
  });
});
