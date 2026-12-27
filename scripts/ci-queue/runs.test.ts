import { describe, expect, it } from "vitest";

import {
  compareText,
  currentRuns,
  isUnfinished,
  lingers,
  MiscountedList,
  pageCount,
  type Run,
  readBehind,
  readBranchRuns,
  readJobs,
  readOpenPullRequests,
  readPullRequest,
  readRemainingCalls,
  readRun,
  readRuns,
  runsOf,
  workflowName,
} from "./runs";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);

const rawRun = (over: object = {}) => ({
  id: 1,
  path: ".github/workflows/test.yaml",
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

const runPage = (...runs: readonly object[]) => ({
  total_count: runs.length,
  workflow_runs: runs,
});

const rawPull = (over: object = {}) => ({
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
  ...over,
});

const pullAnswer = (over: object = {}) => ({
  data: { viewer: { login: "me" }, repository: { pullRequest: rawPull(over) } },
});

const openAnswer = (totalCount: number, ...nodes: readonly object[]) => ({
  data: { viewer: { login: "me" }, repository: { pullRequests: { totalCount, nodes } } },
});

const run = (over: Partial<Run> = {}): Run => ({
  id: 1,
  head: HEAD,
  workflow: ".github/workflows/test.yaml",
  state: "passed",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

describe("pageCount", () => {
  // ----- 正常系 -----
  it.each([
    [0, 1],
    [100, 1],
    [101, 2],
    [999, 10],
  ])("%i 件を %i ページで読む", (total, pages) => {
    expect(pageCount({ total_count: total })).toBe(pages);
  });

  // ----- 異常系 -----
  it("一覧の上限に届いていれば、欠けているかもしれないので断る", () => {
    expect(() => pageCount({ total_count: 1000 })).toThrow("上限");
  });

  it.each([[{}], [null], [[]], ["x"], [{ total_count: -1 }], [{ total_count: 1.5 }]])(
    "総数を読めない答え %j を断る",
    (answer) => {
      expect(() => pageCount(answer)).toThrow("GitHub の答えを読めません");
    },
  );
});

describe("MiscountedList", () => {
  // ----- 正常系 -----
  it("総数より少ない一覧だけを、ほかの読めない答えと見分ける", () => {
    const short = [{ total_count: 2, workflow_runs: [rawRun()] }];
    const repeated = [{ total_count: 1, workflow_runs: [rawRun(), rawRun()] }];

    expect(() => readRuns(short, HEAD)).toThrow(MiscountedList);
    expect(() => readRuns(repeated, HEAD)).not.toThrow(MiscountedList);
  });
});

describe("readRuns", () => {
  // ----- 正常系 -----
  it("すべてのページの run を、使う項目だけにして並べる", () => {
    const pages = [
      { total_count: 2, workflow_runs: [rawRun()] },
      {
        total_count: 2,
        workflow_runs: [
          rawRun({ id: 2, run_attempt: 3, pull_requests: [{ number: 7 }, { number: 8 }] }),
        ],
      },
    ];

    expect(readRuns(pages, HEAD)).toEqual([
      run(),
      run({ id: 2, attempt: 3, pullRequests: [7, 8] }),
    ]);
  });

  it("総数 0 を読めたときは、run が無いと答える", () => {
    expect(readRuns([runPage()], HEAD)).toEqual([]);
  });

  it.each([
    ["success", "passed"],
    ["neutral", "passed"],
    ["skipped", "skipped"],
    ["cancelled", "cancelled"],
    ["failure", "failed"],
    ["timed_out", "failed"],
    ["action_required", "failed"],
    ["startup_failure", "failed"],
    ["stale", "failed"],
  ])("終わった run の結論 %s を %s と読む", (conclusion, state) => {
    expect(readRuns([runPage(rawRun({ conclusion }))], HEAD)[0]?.state).toBe(state);
  });

  it.each([
    ["in_progress", "running"],
    ["queued", "waiting"],
    ["pending", "waiting"],
    ["requested", "waiting"],
    ["waiting", "waiting"],
  ])("終わっていない run の状態 %s を %s と読む", (status, state) => {
    expect(readRuns([runPage(rawRun({ status, conclusion: null }))], HEAD)[0]?.state).toBe(state);
  });

  // ----- 異常系 -----
  it("ページが無ければ断る", () => {
    expect(() => readRuns([], HEAD)).toThrow("件数が合いません");
  });

  it("ページごとに総数が違う一覧を断る", () => {
    const pages = [
      { total_count: 2, workflow_runs: [rawRun()] },
      { total_count: 3, workflow_runs: [rawRun({ id: 2 })] },
    ];

    expect(() => readRuns(pages, HEAD)).toThrow("件数が合いません");
  });

  it("同じ ID が 2 度出る一覧を断る", () => {
    const pages = [{ total_count: 1, workflow_runs: [rawRun(), rawRun()] }];

    expect(() => readRuns(pages, HEAD)).toThrow("ID が重なっています");
  });

  it.each([
    ["ほかの head", { head_sha: BASE }],
    ["ほかの event", { event: "push" }],
  ])("%s の run が混ざった答えを断る", (_, over) => {
    expect(() => readRuns([runPage(rawRun(over))], HEAD)).toThrow("頼んでいない run");
  });

  it.each([
    ["知らない状態", { status: "sleeping", conclusion: null }, "知らない状態"],
    ["知らない結論", { conclusion: "maybe" }, "知らない結論"],
    ["終わったのに結論が無い", { conclusion: null }, "文字列がありません"],
    ["終わっていないのに結論がある", { status: "queued" }, "結論があります"],
    ["試行の番号が無い", { run_attempt: undefined }, "0 以上の整数"],
    ["workflow の名前が空", { path: "" }, "文字列がありません"],
    ["つながる PR の一覧が無い", { pull_requests: null }, "一覧がありません"],
    ["作られた時刻が時刻でない", { created_at: "yesterday" }, "時刻の綴り"],
  ])("%s run を断る", (_, over, reason) => {
    expect(() => readRuns([runPage(rawRun(over))], HEAD)).toThrow(reason);
  });
});

describe("readRun", () => {
  // ----- 正常系 -----
  it("run 1 本の答えを読む", () => {
    expect(readRun(rawRun({ id: 5, run_attempt: 2 }), HEAD, 5)).toEqual(run({ id: 5, attempt: 2 }));
  });

  // ----- 異常系 -----
  it.each([
    ["ほかの head", BASE, 5],
    ["ほかの ID", HEAD, 6],
  ])("%s の run を断る", (_, head, id) => {
    expect(() => readRun(rawRun({ id: 5 }), head, id)).toThrow("頼んでいない run");
  });
});

describe("readRemainingCalls", () => {
  const answer = (remaining: string) =>
    `HTTP/2.0 200 OK\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: ${remaining}\r\n\r\n{}`;

  // ----- 正常系 -----
  it("応答ヘッダーから、残りの回数を読む", () => {
    expect(readRemainingCalls([answer("12")])).toBe(12);
    expect(readRemainingCalls(["HTTP/2.0 200 OK\nx-ratelimit-remaining: 0\n\n{}"])).toBe(0);
  });

  it.each([[["3728", "4536"]], [["4536", "3728"]]])(
    "答えごとに回数が違えば、少ない方を使う（%s）",
    (counts) => {
      expect(readRemainingCalls(counts.map(answer))).toBe(3728);
    },
  );

  // ----- 異常系 -----
  it.each([
    ["回数の無い", "HTTP/2.0 200 OK\n\n{}"],
    ["本文だけに同じ綴りのある", "HTTP/2.0 200 OK\r\n\r\nx-ratelimit-remaining: 5000\r\n\r\n"],
    ["1 行の中で区切れた綴りのある", '{"a":"\u2028x-ratelimit-remaining: 5000\u2028"}\n\n'],
    ["回数が数でない", answer("12a")],
  ])("%s答えを断る", (_label, broken) => {
    expect(() => readRemainingCalls([answer("12"), broken])).toThrow("残りの回数がありません");
  });

  it("数えられる大きさを超えた回数を断る", () => {
    expect(() => readRemainingCalls([answer("9".repeat(309)), answer("12")])).toThrow(
      "0 以上の整数ではありません",
    );
  });

  it("ヘッダーの終わりが無い答えを断る", () => {
    const cut = "HTTP/2.0 200 OK\nx-ratelimit-remaining: 5000\n{}";

    expect(() => readRemainingCalls([cut, answer("12")])).toThrow("終わりがありません");
  });

  it("答えが 1 つも無ければ断る", () => {
    expect(() => readRemainingCalls([])).toThrow("0 以上の整数ではありません");
  });
});

describe("readBranchRuns", () => {
  // ----- 正常系 -----
  it("前の head の run も、それぞれの head を付けて読む", () => {
    const pages = [runPage(rawRun(), rawRun({ id: 2, head_sha: BASE }))];

    expect(readBranchRuns(pages, "feature/a")).toEqual([run(), run({ id: 2, head: BASE })]);
  });

  // ----- 異常系 -----
  it.each([
    ["ほかのブランチ", { head_branch: "feature/b" }],
    ["ほかの event", { event: "push" }],
  ])("%s の run が混ざった答えを断る", (_, over) => {
    expect(() => readBranchRuns([runPage(rawRun(over))], "feature/a")).toThrow("頼んでいない run");
  });
});

describe("readJobs", () => {
  // ----- 正常系 -----
  it("job の名前と、終わったかどうかを読む", () => {
    const page = {
      total_count: 2,
      jobs: [
        { id: 1, name: "test-shard", status: "completed" },
        { id: 2, name: "test", status: "queued" },
      ],
    };

    expect(readJobs([page])).toEqual([
      { name: "test-shard", finished: true },
      { name: "test", finished: false },
    ]);
  });

  // ----- 異常系 -----
  it("知らない状態の job を断る", () => {
    const page = { total_count: 1, jobs: [{ id: 1, name: "test", status: "sleeping" }] };

    expect(() => readJobs([page])).toThrow("知らない状態");
  });
});

describe("readPullRequest", () => {
  // ----- 正常系 -----
  it("PR の状態と、head と base の先頭を読む", () => {
    expect(readPullRequest(pullAnswer())).toEqual({
      number: 7,
      open: true,
      fork: false,
      mine: true,
      autoMerge: false,
      head: { name: "feature/a", sha: HEAD },
      base: { name: "release/v1.0.0", sha: BASE },
      mergeability: "clean",
    });
  });

  it.each([
    ["閉じた PR", { state: "MERGED" }, { open: false }],
    ["fork の PR", { isCrossRepository: true }, { fork: true }],
    ["ほかの作者の PR", { author: { login: "bot" } }, { mine: false }],
    ["作者が消えた PR", { author: null }, { mine: false }],
    ["自動 merge が有効な PR", { autoMergeRequest: { enabledAt: "x" } }, { autoMerge: true }],
    ["衝突している PR", { mergeable: "CONFLICTING" }, { mergeability: "conflicting" }],
    ["判定中の PR", { mergeable: "UNKNOWN" }, { mergeability: "undecided" }],
  ])("%s を読み分ける", (_, over, expected) => {
    expect(readPullRequest(pullAnswer(over))).toMatchObject(expected);
  });

  // ----- 異常系 -----
  it.each([
    ["PR が無い", { data: { viewer: { login: "me" }, repository: { pullRequest: null } } }],
    ["知らない mergeable", pullAnswer({ mergeable: "MAYBE" })],
    ["SHA でない head", pullAnswer({ headRefOid: "main" })],
    ["base のブランチが消えている", pullAnswer({ baseRef: null })],
    ["fork かどうかが無い", pullAnswer({ isCrossRepository: null })],
  ])("%s 答えを断る", (_, answer) => {
    expect(() => readPullRequest(answer)).toThrow("GitHub の答えを読めません");
  });
});

describe("readOpenPullRequests", () => {
  // ----- 正常系 -----
  it("開いている PR をすべて読む", () => {
    const answer = openAnswer(2, rawPull(), rawPull({ number: 8, author: { login: "bot" } }));

    expect(readOpenPullRequests(answer).map(({ number, mine }) => [number, mine])).toEqual([
      [7, true],
      [8, false],
    ]);
  });

  // ----- 異常系 -----
  it("1 回で読み切れない数の PR が開いていれば断る", () => {
    expect(() => readOpenPullRequests(openAnswer(101, rawPull()))).toThrow("件数が合いません");
  });
});

describe("readBehind", () => {
  // ----- 正常系 -----
  it("base から遅れているコミットの数を読む", () => {
    expect(readBehind({ behind_by: 3 })).toBe(3);
  });
});

describe("currentRuns", () => {
  // ----- 正常系 -----
  it("workflow ごとに、いちばん新しい run だけを残す", () => {
    const old = run({ id: 4, state: "cancelled" });
    const later = run({ id: 2, createdAt: "2026-01-01T00:01:00Z" });
    const other = run({ id: 3, workflow: ".github/workflows/lint.yaml", state: "failed" });

    expect(currentRuns([old, later, other])).toEqual([other, later]);
  });

  it("同じ時刻に作られた run は、ID が大きいほうを残す", () => {
    const later = run({ id: 9 });

    expect(currentRuns([run({ id: 8 }), later])).toEqual([later]);
  });

  it("飛ばされただけの新しい run で、前の run の失敗を隠さない", () => {
    const failed = run({ id: 1, state: "failed" });
    const skipped = run({ id: 2, state: "skipped", createdAt: "2026-01-01T00:01:00Z" });

    expect(currentRuns([failed, skipped])).toEqual([failed]);
  });

  it("飛ばされた run しか無ければ、新しいほうを残す", () => {
    const later = run({ id: 2, state: "skipped" });

    expect(currentRuns([run({ id: 1, state: "skipped" }), later])).toEqual([later]);
  });
});

describe("isUnfinished", () => {
  // ----- 正常系 -----
  it.each([
    ["running", true],
    ["waiting", true],
    ["passed", false],
    ["cancelled", false],
  ] as const)("%s の run を %s と答える", (state, expected) => {
    expect(isUnfinished(run({ state }))).toBe(expected);
  });
});

describe("lingers", () => {
  // ----- 正常系 -----
  const shard = { name: "test-shard", finished: true };

  it("取り消しの後も残る job だけが終わっていなければ、残っているだけとみなす", () => {
    expect(lingers(run({ state: "waiting" }), [shard, { name: "test", finished: false }])).toBe(
      true,
    );
  });

  it.each([
    [
      "ほかの job も終わっていない",
      [
        { ...shard, finished: false },
        { name: "test", finished: false },
      ],
    ],
    ["次の job がまだ一覧に無い", [shard]],
    ["job が 1 つも無い", []],
  ])("%s run は、取り消しが要るとみなす", (_, jobs) => {
    expect(lingers(run({ state: "running" }), jobs)).toBe(false);
  });

  it.each([
    ["test", "test"],
    ["vrt", "vrt-comment"],
    ["e2e", "e2e-comment"],
    ["a11y", "a11y-comment"],
    ["sonarcloud", "sonarcloud-report"],
  ])("%s では %s を、取り消しの後も残る job とみなす", (workflow, name) => {
    const subject = run({ workflow: `.github/workflows/${workflow}.yaml`, state: "waiting" });

    expect(lingers(subject, [{ name, finished: false }])).toBe(true);
  });

  it("ほかの workflow の、同じ名前の job は残る job とみなさない", () => {
    const lint = run({ workflow: ".github/workflows/lint.yaml", state: "running" });

    expect(lingers(lint, [{ name: "test", finished: false }])).toBe(false);
  });
});

describe("workflowName", () => {
  // ----- 正常系 -----
  it.each([
    [".github/workflows/e2e.yaml", "e2e"],
    [".github/workflows/a11y.yml", "a11y"],
    ["dynamic/scan", "scan"],
  ])("%s を %s と呼ぶ", (workflow, name) => {
    expect(workflowName({ workflow })).toBe(name);
  });
});

describe("runsOf", () => {
  // ----- 正常系 -----
  it("同じ head にある、ほかの PR の run を除く", () => {
    const own = run({ id: 1 });

    expect(runsOf([own, run({ id: 2, pullRequests: [8] })], 7)).toEqual({
      own: [own],
      doubtful: false,
    });
  });

  it.each([
    ["いくつもの PR につながる", [7, 8]],
    ["どの PR にもつながらない", []],
  ])("%s run があれば、決められないと答える", (_, pullRequests) => {
    expect(runsOf([run({ pullRequests })], 7)).toEqual({ own: [], doubtful: true });
  });
});

describe("compareText", () => {
  // ----- 正常系 -----
  it.each([
    ["a", "b", -1],
    ["b", "a", 1],
    ["a", "a", 0],
    ["B", "a", -1],
  ])("%j と %j を、文字の番号の順で比べる", (a, b, expected) => {
    expect(compareText(a, b)).toBe(expected);
  });
});
