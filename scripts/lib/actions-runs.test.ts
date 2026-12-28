import { describe, expect, it } from "vitest";

import {
  apiReader,
  compareText,
  count,
  currentRuns,
  flag,
  isSettling,
  isUnfinished,
  list,
  listed,
  MiscountedList,
  pageCount,
  type Run,
  readBehind,
  readBranchRuns,
  readJobs,
  readOpenPullRequests,
  readPullRequest,
  readRun,
  readRuns,
  record,
  runState,
  runsOf,
  sha,
  text,
  unreadable,
  workflowName,
} from "./actions-runs";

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

describe("apiReader", () => {
  const recorder = (answer: (args: readonly string[]) => unknown) => {
    const calls: (readonly string[])[] = [];
    const reader = apiReader(async (args) => {
      calls.push(args);

      return JSON.stringify(answer(args));
    }, "持ち主/名前");

    return { calls, reader };
  };

  // ----- 正常系 -----
  it("API の答えを JSON として読む", async () => {
    const { calls, reader } = recorder(() => ({ id: 1 }));

    expect(await reader.json(["repos/a"])).toEqual({ id: 1 });
    expect(calls).toEqual([["api", "repos/a"]]);
  });

  it("一覧を、総数から決めたページの数だけ順に並べて読む", async () => {
    const { calls, reader } = recorder(([, endpoint = ""]) => ({
      total_count: 201,
      page: endpoint.at(-1),
    }));

    expect(await reader.pages("list?a=1")).toEqual(
      ["1", "2", "3"].map((page) => ({ total_count: 201, page })),
    );
    expect(calls).toEqual([1, 2, 3].map((page) => ["api", `list?a=1&per_page=100&page=${page}`]));
  });

  it("GraphQL の問い合わせに、リポジトリの持ち主と名前を添える", async () => {
    const { calls, reader } = recorder(() => ({ data: {} }));
    await reader.graphql("問い合わせ");
    await reader.graphql("問い合わせ", ["-F", "number=7"]);
    const common = "api graphql -f query=問い合わせ -f owner=持ち主 -f name=名前".split(" ");

    expect(calls).toEqual([common, [...common, "-F", "number=7"]]);
  });

  // ----- 異常系 -----
  it("呼び出しが失敗すれば、そのまま投げる", async () => {
    const reader = apiReader(async () => {
      throw new Error("届かない");
    }, "持ち主/名前");

    await expect(reader.json(["repos/a"])).rejects.toThrow("届かない");
  });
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

describe("isSettling", () => {
  // ----- 正常系 -----
  it.each([
    ["2026-01-01T00:01:59Z", true],
    ["2026-01-01T00:02:00Z", false],
  ])(
    "いちばん新しい run が作られてから 2 分のあいだだけ、欠けているかもしれないとみなす（%s）",
    (now, expected) => {
      const runs = [run(), run({ id: 2, createdAt: "2025-12-31T23:00:00Z" })];

      expect(isSettling(runs, Date.parse(now))).toBe(expected);
    },
  );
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

describe("listed", () => {
  // ----- 正常系 -----
  it("分けて返された一覧を、順につなぐ", () => {
    const pages = [
      { total_count: 2, jobs: [{ id: 1 }] },
      { total_count: 2, jobs: [{ id: 2 }] },
    ];

    expect(listed(pages, "jobs")).toEqual([{ id: 1 }, { id: 2 }]);
  });

  // ----- 異常系 -----
  it("件数が合わない一覧を、見分けられる形で断る", () => {
    expect(() => listed([{ total_count: 2, jobs: [{ id: 1 }] }], "jobs")).toThrow(MiscountedList);
  });

  it("件数が合っても、ID が重なる一覧を断る", () => {
    expect(() =>
      listed([{ total_count: 1, check_runs: [{ id: 1 }, { id: 1 }] }], "check_runs"),
    ).toThrow("ID が重なっています");
  });
});

describe("runState", () => {
  // ----- 正常系 -----
  it.each([
    ["in_progress", null, "running"],
    ["queued", null, "waiting"],
    ["completed", "success", "passed"],
    ["completed", "neutral", "passed"],
    ["completed", "skipped", "skipped"],
    ["completed", "failure", "failed"],
    ["completed", "cancelled", "cancelled"],
  ])("%s と %s を %s に読む", (status, conclusion, expected) => {
    expect(runState({ status, conclusion })).toBe(expected);
  });

  // ----- 異常系 -----
  it.each([
    ["知らない状態", "知らない", null],
    ["知らない結論", "completed", "知らない"],
    ["終わったのに結論が無い", "completed", null],
    ["終わっていないのに結論がある", "queued", "success"],
  ])("%sを断る", (_, status, conclusion) => {
    expect(() => runState({ status, conclusion })).toThrow();
  });
});

describe("record", () => {
  // ----- 正常系 -----
  it("値の項目を読む", () => {
    expect(record({ id: 1 })).toEqual({ id: 1 });
  });

  // ----- 異常系 -----
  it.each([[null], [undefined], ["x"], [[1]]])("項目を持たない値を断る（%j）", (value) => {
    expect(() => record(value)).toThrow("項目がありません");
  });
});

describe("list", () => {
  // ----- 正常系 -----
  it("一覧を読む", () => {
    expect(list([1])).toEqual([1]);
  });

  // ----- 異常系 -----
  it.each([[null], [{ length: 0 }], ["x"]])("配列でない値を断る（%j）", (value) => {
    expect(() => list(value)).toThrow("一覧がありません");
  });
});

describe("text", () => {
  // ----- 正常系 -----
  it("文字列を読む", () => {
    expect(text("x")).toBe("x");
  });

  // ----- 異常系 -----
  it.each([[""], [null], [1]])("空か、文字列でない値を断る（%j）", (value) => {
    expect(() => text(value)).toThrow("文字列がありません");
  });
});

describe("sha", () => {
  // ----- 正常系 -----
  it("SHA を読む", () => {
    expect(sha(HEAD)).toBe(HEAD);
  });

  // ----- 異常系 -----
  it.each(["a".repeat(39), "a".repeat(41), "g".repeat(40), "HEAD"])(
    "SHA の綴りでない値を断る（%s）",
    (value) => {
      expect(() => sha(value)).toThrow("SHA の綴りではありません");
    },
  );
});

describe("count", () => {
  // ----- 正常系 -----
  it.each([0, 1, Number.MAX_SAFE_INTEGER])("0 以上の整数を読む（%d）", (value) => {
    expect(count(value)).toBe(value);
  });

  // ----- 異常系 -----
  it.each([[-1], [1.5], [Number.MAX_SAFE_INTEGER + 1], ["1"], [null]])(
    "0 以上の整数でない値を断る（%j）",
    (value) => {
      expect(() => count(value)).toThrow("0 以上の整数ではありません");
    },
  );
});

describe("flag", () => {
  // ----- 正常系 -----
  it.each([true, false])("真偽値を読む（%s）", (value) => {
    expect(flag(value)).toBe(value);
  });

  // ----- 異常系 -----
  it.each([[null], ["true"], [0]])("真偽値でない値を断る（%j）", (value) => {
    expect(() => flag(value)).toThrow("真偽値がありません");
  });
});

describe("unreadable", () => {
  // ----- 正常系 -----
  it("GitHub の答えを読めないことと、その理由を文言にする", () => {
    expect(unreadable("理由").message).toBe("GitHub の答えを読めません: 理由");
  });
});
