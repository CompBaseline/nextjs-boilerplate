import { describe, expect, it } from "vitest";
import { CI_WORKFLOW, type PullRequest, type Run } from "../../lib/actions-runs";
import type { FinishedJob } from "../../lib/finished-jobs";
import { baseMark } from "../../lib/judged-base";
import { INHERITED, inheritedMark } from "../inherit/checks";
import {
  type Check,
  gather,
  type Reading,
  readCandidate,
  readChecks,
  readConversations,
  readPullRequestRun,
  readScanSteps,
  readStatuses,
  type Scan,
  type Source,
} from "./answers";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const MERGE = "c".repeat(40);

const done = (name: string, ...steps: readonly string[]): FinishedJob => ({
  name,
  succeeded: true,
  steps: steps.map((step) => ({ name: step, succeeded: true })),
});
const scoping = (base: string): FinishedJob => done("static", baseMark(base));

/** 全部の検査が走って通った CI の job。 */
const JOBS = [scoping(BASE), ...INHERITED.map(({ verdict }) => done(verdict))];

/** 挙げた検査を引き継いだ CI の job。 */
function inheriting(...ids: readonly string[]): readonly FinishedJob[] {
  const absent = INHERITED.filter(({ id }) => ids.includes(id)).map(({ verdict }) => verdict);

  return [
    ...JOBS.filter(({ name }) => !absent.includes(name)),
    done("inherit", ...ids.map(inheritedMark)),
  ];
}

const SCAN: Scan = {
  workflow: ".github/workflows/codeql.yaml",
  scan: { job: "codeql", name: "走査" },
  report: { job: "報告の job", name: "送る" },
  check: "CodeQL",
};

const PULL: PullRequest = {
  number: 7,
  open: true,
  fork: false,
  mine: true,
  mergeability: "clean",
  autoMerge: false,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: BASE },
};

const MOVED: PullRequest = { ...PULL, base: { ...PULL.base, sha: "d".repeat(40) } };

const run = (over: Partial<Run> = {}): Run => ({
  id: 1,
  head: HEAD,
  workflow: ".github/workflows/codeql.yaml",
  state: "passed",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

const check = (over: Partial<Check> = {}): Check => ({
  id: 1,
  app: "github-advanced-security",
  name: "CodeQL",
  state: "passed",
  conclusion: "success",
  annotations: 0,
  runId: null,
  ...over,
});

const source = (over: Partial<Source> = {}): Source => ({
  candidate: async () => ({ pull: PULL, mergeCommit: MERGE }),
  behind: async () => 0,
  runs: async () => [run()],
  run: async () => null,
  checks: async (sha) => (sha === HEAD ? [check()] : []),
  statuses: async () => [],
  scanSteps: async () => ({ scanned: true, reported: true }),
  jobs: async () => JOBS,
  inheritable: async () => [],
  unresolved: async () => 0,
  ...over,
});

const gathered = (over: Partial<Source> = {}) => gather(source(over), 7, [SCAN]);

const rawPull = (over: object = {}) => ({
  data: {
    viewer: { login: "me" },
    repository: {
      pullRequest: {
        number: 7,
        state: "OPEN",
        isCrossRepository: false,
        author: { login: "me" },
        mergeable: "MERGEABLE",
        autoMergeRequest: null,
        headRefName: "feature/a",
        headRefOid: HEAD,
        baseRefName: "release/v1.0.0",
        baseRef: { target: { oid: BASE } },
        potentialMergeCommit: { oid: MERGE },
        ...over,
      },
    },
  },
});

const rawRun = (over: object = {}) => ({
  id: 1,
  path: ".github/workflows/codeql.yaml",
  event: "pull_request",
  head_branch: "feature/a",
  head_sha: HEAD,
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  created_at: "2026-01-01T00:00:00Z",
  pull_requests: [{ number: 7 }],
  ...over,
});

const rawCheck = (over: object = {}) => ({
  id: 5,
  name: "CodeQL",
  status: "completed",
  conclusion: "success",
  details_url: "https://example.com/runs/5",
  app: { slug: "github-advanced-security" },
  output: { annotations_count: 0 },
  ...over,
});

const checkPage = (...checks: readonly object[]) => ({
  total_count: checks.length,
  check_runs: checks,
});

const jobPage = (...jobs: readonly object[]) => ({
  total_count: jobs.length,
  jobs: jobs.map((job, index) => ({ id: index + 1, ...job })),
});

const threads = (hasNextPage: boolean, ...resolved: readonly unknown[]) => ({
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          pageInfo: { hasNextPage, endCursor: "次" },
          nodes: resolved.map((isResolved) => ({ isResolved })),
        },
      },
    },
  },
});

describe("gather", () => {
  // ----- 正常系 -----
  it("この PR の run と、どの PR のものか決められない run を分け、ほかの PR の run は除く", async () => {
    const own = run();
    const shared = run({ id: 2, pullRequests: [7, 8] });
    const { reading } = await gathered({
      runs: async () => [run({ id: 3, pullRequests: [8] }), shared, own],
    });

    expect(reading.runs).toEqual([own]);
    expect(reading.unowned).toEqual([shared]);
  });

  it("検査が指していて一覧に無い run を、直接読んで足す", async () => {
    const lost = run({ id: 9, state: "failed" });
    const asked: number[] = [];
    const { reading } = await gathered({
      checks: async () => [
        check({ id: 2, app: "github-actions", runId: 1 }),
        check({ id: 3, app: "github-actions", runId: 9 }),
        check({ id: 4, app: "github-actions", runId: 9 }),
      ],
      run: async (id) => {
        asked.push(id);

        return lost;
      },
    });

    expect(reading.runs).toEqual([run(), lost]);
    expect(asked).toEqual([9, 9]);
  });

  it("検査が指す run が PR で始まったものでなければ、足さない", async () => {
    const { reading } = await gathered({
      checks: async () => [check({ app: "github-actions", runId: 9 })],
    });

    expect(reading.runs).toEqual([run()]);
  });

  it("GitHub Actions の外の検査と commit status を、head と試しの merge commit の両方から集める", async () => {
    const { reading } = await gathered({
      checks: async (sha) =>
        sha === HEAD
          ? [check({ id: 2 }), check({ id: 3, app: "github-actions", runId: 1 })]
          : [check({ id: 1, name: "外の検査" })],
      statuses: async (sha) => [{ context: sha, state: "success" }],
    });

    expect(reading.checks.map(({ name }) => name)).toEqual(["外の検査", "CodeQL"]);
    expect(reading.statuses.map(({ context }) => context)).toEqual([HEAD, MERGE]);
  });

  it("走査が動いて、結果の検査もあれば、欠けた道具は無い", async () => {
    expect((await gathered()).unreported).toEqual([]);
  });

  it.each<[string, Partial<Source>]>([
    ["走査が飛ばされた", { scanSteps: async () => ({ scanned: false, reported: false }) }],
    ["走査の run がまだ終わっていない", { runs: async () => [run({ state: "running" })] }],
    [
      "走査の workflow が動いていない",
      { runs: async () => [run({ workflow: ".github/workflows/test.yaml" })] },
    ],
  ])("%sなら、結果の検査が無くても欠けたとはみなさない", async (_, over) => {
    expect((await gathered({ checks: async () => [], ...over })).unreported).toEqual([]);
  });

  it("CI が引き継いだと書いた検査を、この PR の head と base で確かめる", async () => {
    const asked: unknown[] = [];
    const { unconfirmed } = await gathered({
      runs: async () => [run({ id: 4, workflow: CI_WORKFLOW })],
      jobs: async (id) => {
        asked.push([id, 1]);
        return inheriting("test");
      },
      inheritable: async (subject) => {
        asked.push(subject);
        return ["test", "dast"];
      },
    });

    expect(unconfirmed).toEqual([]);
    expect(asked).toEqual([[4, 1], { head: HEAD, base: "release/v1.0.0", baseSha: BASE, pull: 7 }]);
  });

  it("通っていない CI の run と、ほかの workflow の run からは、走らなかった検査を探さない", async () => {
    const jobs = async () => {
      throw new Error("読んではいけません");
    };
    const runs = async () => [
      run({ id: 4, workflow: CI_WORKFLOW, state: "failed" }),
      run({ id: 5, workflow: ".github/workflows/lighthouse.yaml" }),
    ];

    expect(await gathered({ runs, jobs })).toMatchObject({ judged: true, unconfirmed: [] });
  });

  it("通った CI の run が、どれもいまの base を調べていれば、その base の結果とみなす", async () => {
    const runs = async () => [
      run({ id: 4, workflow: CI_WORKFLOW }),
      run({ id: 5, workflow: CI_WORKFLOW }),
    ];

    expect((await gathered({ runs })).judged).toBe(true);
  });

  it.each([
    { when: "前の run だけが、ほかの base を調べた", id: 4, replaced: [scoping("d".repeat(40))] },
    { when: "後の run だけが、ほかの base を調べた", id: 5, replaced: [scoping("d".repeat(40))] },
    { when: "前の run だけが、調べた base を残していない", id: 4, replaced: [] },
    { when: "後の run だけが、調べた base を残していない", id: 5, replaced: [] },
  ])("$whenなら、いまの base の結果とみなさない", async ({ id: other, replaced }) => {
    const runs = async () => [
      run({ id: 4, workflow: CI_WORKFLOW }),
      run({ id: 5, workflow: CI_WORKFLOW }),
    ];
    const inherited = inheriting("test");
    const jobs = async (id: number) =>
      id === other ? [...replaced, ...inherited.slice(1)] : inherited;

    expect((await gathered({ runs, jobs })).judged).toBe(false);
  });

  it("引き継いだと書いた検査が無ければ、直前の commit を読まない", async () => {
    const inheritable = async () => {
      throw new Error("読んではいけません");
    };

    expect(
      (await gathered({ runs: async () => [run({ workflow: CI_WORKFLOW })], inheritable }))
        .unconfirmed,
    ).toEqual([]);
  });

  it("未解決の会話の数を渡す", async () => {
    expect((await gathered({ unresolved: async () => 2 })).reading.unresolved).toBe(2);
  });

  // ----- 異常系 -----
  it("走っていない検査のうち、理由が無いものと、引き継ぎを確かめられないものを挙げる", async () => {
    const { unconfirmed } = await gathered({
      runs: async () => [run({ workflow: CI_WORKFLOW })],
      jobs: async () => inheriting("test", "dast").filter(({ name }) => name !== "app-build"),
      inheritable: async () => ["dast"],
    });

    expect(unconfirmed).toEqual(["app-build", "test"]);
  });

  it.each([[[]], [[check({ app: "外の app" })]]])(
    "走査が動いたのに、code scanning の検査が無い道具を 1 回だけ挙げる",
    async (checks) => {
      const { unreported } = await gathered({
        runs: async () => [run(), run({ id: 2 })],
        checks: async () => checks,
      });

      expect(unreported).toEqual(["CodeQL"]);
    },
  );

  it("検査があっても、報告を送っていなければ挙げる", async () => {
    const { unreported } = await gathered({
      scanSteps: async () => ({ scanned: true, reported: false }),
    });

    expect(unreported).toEqual(["CodeQL"]);
  });

  it("試しの merge commit の検査だけが指す run も、直接読んで足す", async () => {
    const lost = run({ id: 9, state: "failed" });
    const { reading } = await gathered({
      checks: async (sha) =>
        sha === MERGE ? [check({ app: "github-actions", runId: 9 })] : [check()],
      run: async () => lost,
    });

    expect(reading.runs).toEqual([run(), lost]);
  });

  it("試しの merge commit がまだ無ければ、head だけを読む", async () => {
    const asked: string[] = [];
    await gathered({
      candidate: async () => ({ pull: PULL, mergeCommit: null }),
      checks: async (sha) => {
        asked.push(sha);

        return [check()];
      },
    });

    expect(asked).toEqual([HEAD, HEAD]);
  });

  it("終わっていない検査が残っているのに、一覧では終わっている run を挙げる", async () => {
    const unfinished = { app: "github-actions", state: "running", conclusion: null } as const;
    const waiting = run({ id: 2, state: "waiting" });
    const { reading } = await gathered({
      runs: async () => [run(), waiting, run({ id: 3 })],
      checks: async () => [
        check({ ...unfinished, id: 2, runId: 1 }),
        check({ ...unfinished, id: 3, runId: 2 }),
        check({ id: 4, app: "github-actions", runId: 3 }),
      ],
    });

    expect(reading.stale).toEqual([run()]);
  });

  it("終わっていない検査が試しの merge commit にだけあっても、その run を挙げる", async () => {
    const { reading } = await gathered({
      checks: async (sha) =>
        sha === MERGE
          ? [check({ app: "github-actions", state: "running", conclusion: null, runId: 1 })]
          : [check()],
    });

    expect(reading.stale).toEqual([run()]);
  });

  it.each<[string, Partial<Source>, Partial<Reading>]>([
    [
      "base の先頭",
      { candidate: async () => ({ pull: MOVED, mergeCommit: MERGE }) },
      { pull: MOVED },
    ],
    [
      "試しの merge commit",
      { candidate: async () => ({ pull: PULL, mergeCommit: BASE }) },
      { mergeCommit: BASE },
    ],
    ["base からの遅れ", { behind: async () => 1 }, { behind: 1 }],
    ["run", { runs: async () => [run({ attempt: 2 })] }, { runs: [run({ attempt: 2 })] }],
    [
      "検査",
      { checks: async (sha) => (sha === HEAD ? [check({ state: "failed" })] : []) },
      { checks: [check({ state: "failed" })] },
    ],
    [
      "commit status",
      { statuses: async (sha) => (sha === HEAD ? [{ context: "外", state: "failure" }] : []) },
      { statuses: [{ context: "外", state: "failure" }] },
    ],
    ["会話", { unresolved: async () => 1 }, { unresolved: 1 }],
  ])("走査の step を読み終えた後に、%sをもう一度読む", async (_, changed, expected) => {
    const before = source();
    const current = { ...before };
    const { reading, later } = await gather(
      {
        ...before,
        candidate: (number) => current.candidate(number),
        behind: (pull) => current.behind(pull),
        runs: (sha) => current.runs(sha),
        checks: (sha) => current.checks(sha),
        statuses: (sha) => current.statuses(sha),
        unresolved: (number) => current.unresolved(number),
        scanSteps: async () => {
          Object.assign(current, changed);

          return { scanned: true, reported: true };
        },
      },
      7,
      [SCAN],
    );

    expect(later).toEqual({ ...reading, ...expected });
    expect(later).not.toEqual(reading);
  });
});

describe("readCandidate", () => {
  // ----- 正常系 -----
  it("PR と、試しの merge commit を読む", () => {
    expect(readCandidate(rawPull())).toEqual({ pull: PULL, mergeCommit: MERGE });
  });

  it("試しの merge commit がまだ無ければ null にする", () => {
    expect(readCandidate(rawPull({ potentialMergeCommit: null })).mergeCommit).toBeNull();
  });

  // ----- 異常系 -----
  it.each([[undefined], [{ oid: "短い" }]])(
    "試しの merge commit を読めなければ断る",
    (potentialMergeCommit) => {
      expect(() => readCandidate(rawPull({ potentialMergeCommit }))).toThrow();
    },
  );
});

describe("readPullRequestRun", () => {
  // ----- 正常系 -----
  it("PR で始まった run を読む", () => {
    expect(readPullRequestRun(rawRun(), HEAD, 1)).toEqual(run());
  });

  it("ほかのきっかけで始まった run は null にする", () => {
    expect(readPullRequestRun(rawRun({ event: "push" }), HEAD, 1)).toBeNull();
  });

  // ----- 異常系 -----
  it("頼んだ run でなければ断る", () => {
    expect(() => readPullRequestRun(rawRun(), HEAD, 2)).toThrow();
  });
});

describe("readChecks", () => {
  // ----- 正常系 -----
  it("すべてのページの検査を読む", () => {
    const pages = [
      { total_count: 2, check_runs: [rawCheck({ output: { annotations_count: 4 } })] },
      {
        total_count: 2,
        check_runs: [rawCheck({ id: 6, status: "in_progress", conclusion: null })],
      },
    ];

    expect(readChecks(pages)).toEqual([
      check({ id: 5, annotations: 4 }),
      check({ id: 6, state: "running", conclusion: null }),
    ]);
  });

  it("GitHub Actions の検査からは、run の ID を読む", () => {
    const raw = rawCheck({
      app: { slug: "github-actions" },
      details_url: "https://github.com/o/r/actions/runs/123/job/456",
    });

    expect(readChecks([checkPage(raw)])[0]?.runId).toBe(123);
  });

  it("中立の検査は、通った状態にして結論を残す", () => {
    expect(readChecks([checkPage(rawCheck({ conclusion: "neutral" }))])[0]).toMatchObject({
      state: "passed",
      conclusion: "neutral",
    });
  });

  // ----- 異常系 -----
  it.each([
    ["知らない結論", rawCheck({ conclusion: "知らない" })],
    ["知らない状態", rawCheck({ status: "知らない" })],
    ["app が無い", rawCheck({ app: null })],
    ["注釈の数が無い", rawCheck({ output: {} })],
    ["run を指さない GitHub Actions の検査", rawCheck({ app: { slug: "github-actions" } })],
  ])("%sなら断る", (_, raw) => {
    expect(() => readChecks([checkPage(raw)])).toThrow();
  });

  it("件数が合わなければ断る", () => {
    expect(() => readChecks([{ total_count: 2, check_runs: [rawCheck()] }])).toThrow();
  });
});

describe("readStatuses", () => {
  // ----- 正常系 -----
  it("context ごとの最新を読む", () => {
    const answer = {
      state: "failure",
      total_count: 1,
      statuses: [{ context: "外", state: "failure" }],
    };

    expect(readStatuses(answer)).toEqual([{ context: "外", state: "failure" }]);
  });

  it("1 つも無ければ、まとめの状態が pending でも空にする", () => {
    expect(readStatuses({ state: "pending", total_count: 0, statuses: [] })).toEqual([]);
  });

  // ----- 異常系 -----
  it("1 回の答えに全部が入っていなければ断る", () => {
    expect(() => readStatuses({ total_count: 1, statuses: [] })).toThrow("件数が合いません");
  });
});

describe("readScanSteps", () => {
  const scanJob = (over: object = {}) => ({
    name: "codeql",
    conclusion: "success",
    steps: [
      { name: "準備", conclusion: "success" },
      { name: "走査", conclusion: "success" },
    ],
    ...over,
  });
  const reportJob = (conclusion: string | null) => ({
    name: "報告の job",
    conclusion: "success",
    steps: [{ name: "送る", conclusion }],
  });

  // ----- 正常系 -----
  it.each([
    ["success", true],
    ["skipped", false],
    ["failure", false],
    [null, false],
  ])(
    "別の job の送る step は、成功で終わったときだけ送ったと読む（%s）",
    (conclusion, reported) => {
      expect(readScanSteps([jobPage(scanJob(), reportJob(conclusion))], SCAN)).toEqual({
        scanned: true,
        reported,
      });
    },
  );

  it("走査の step にまだ結論が無ければ、動いたと読む", () => {
    const steps = [{ name: "走査", conclusion: null }];

    expect(readScanSteps([jobPage(scanJob({ steps }), reportJob("success"))], SCAN)).toEqual({
      scanned: true,
      reported: true,
    });
  });

  it.each([
    ["step", { steps: [{ name: "走査", conclusion: "skipped" }] }],
    ["job", { conclusion: "skipped", steps: [] }],
  ])("走査の %s が飛ばされていれば、動いていないと読む", (_, over) => {
    expect(readScanSteps([jobPage(scanJob(over), reportJob("success"))], SCAN)).toEqual({
      scanned: false,
      reported: true,
    });
  });

  // ----- 異常系 -----
  it("job が無ければ断る", () => {
    expect(() => readScanSteps([jobPage(scanJob())], SCAN)).toThrow(
      "job の 報告の job がありません",
    );
  });

  it("step が無ければ断る", () => {
    const page = jobPage(scanJob({ steps: [] }), reportJob("success"));

    expect(() => readScanSteps([page], SCAN)).toThrow("step の「走査」がありません");
  });
});

describe("readConversations", () => {
  // ----- 正常系 -----
  it("未解決の会話だけを数え、最後のページなら次は null", () => {
    expect(readConversations(threads(false, true, false, false))).toEqual({
      unresolved: 2,
      next: null,
    });
  });

  it("続きがあれば、次のページの位置を返す", () => {
    expect(readConversations(threads(true)).next).toBe("次");
  });

  // ----- 異常系 -----
  it("解決したかどうかを読めなければ断る", () => {
    expect(() => readConversations(threads(false, null))).toThrow();
  });
});
