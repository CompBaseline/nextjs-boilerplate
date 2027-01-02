import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequest, Run } from "../../lib/actions-runs";
import {
  type Entry,
  observe,
  pullRequestNumbers,
  renderAssigned,
  renderOthers,
  requireOpen,
  slotCount,
} from "./queue";
import type { HoldRecord } from "./record";
import { LINGERING_JOBS } from "./runs";

const HEAD = "a".repeat(40);
const NOW = Date.parse("2026-01-01T01:00:00Z");
const TEST = ".github/workflows/a11y.yaml";
const LINT = ".github/workflows/lint.yaml";
const DEPLOY = ".github/workflows/deploy-docs.yaml";

const pull = (number: number, over: Partial<PullRequest> = {}): PullRequest => ({
  number,
  open: true,
  fork: false,
  mine: true,
  autoMerge: false,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: "b".repeat(40) },
  mergeability: "clean",
  ...over,
});

const run = (over: Partial<Run> = {}): Run => ({
  id: 1,
  head: HEAD,
  workflow: TEST,
  state: "running",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});

const held = (...runs: HoldRecord["runs"]): HoldRecord => ({
  pullRequest: 7,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: "b".repeat(40) },
  runs,
});

const entry = (number: number, over: Partial<Entry> = {}): Entry => ({
  pull: pull(number),
  runs: [run()],
  doubtful: false,
  record: null,
  lingering: new Map(),
  behind: 0,
  ...over,
});

const startedAt = (minute: number) => ({ createdAt: `2026-01-01T00:0${minute}:00Z` });

const cellsOf = (subject: Entry) =>
  renderAssigned([subject], 3, NOW)
    .split("\n")
    .find((line) => line.startsWith(`| #${subject.pull.number} `))
    ?.split("|")
    .slice(2, -1)
    .map((value) => value.trim());

const cell = (
  subject: Entry,
  column: "base" | "成功" | "停止" | "実行" | "残り" | "取り消し" | "失敗" | "未了",
) =>
  cellsOf(subject)?.[
    ["head", "実行", "成功", "飛ばし", "失敗", "取り消し", "未了", "停止", "残り", "base"].indexOf(
      column,
    )
  ];

const both = held({ id: 1, workflow: TEST, attempt: 1 }, { id: 2, workflow: LINT, attempt: 1 });
const a11y = (over: Partial<Run>) => run({ id: 1, state: "cancelled", ...over });
const lint = (over: Partial<Run>) => run({ id: 2, workflow: LINT, state: "cancelled", ...over });

describe("slotCount", () => {
  // ----- 正常系 -----
  it.each([
    ["2", 3],
    ["3", 3],
    ["4", 4],
    ["5", 5],
    ["6", 5],
  ])("worker が %s 人なら、枠を %i にする", (workers, expected) => {
    expect(slotCount(workers, "")).toBe(expected);
  });

  it.each([
    ["0", 0],
    ["1", 1],
    ["9", 9],
  ])("SLOTS=%s は、丸めずに枠にする", (slots, expected) => {
    expect(slotCount("", slots)).toBe(expected);
  });

  // ----- 異常系 -----
  it.each([
    ["", ""],
    ["3", "3"],
  ])("WORKERS=%j と SLOTS=%j の組を断る", (workers, slots) => {
    expect(() => slotCount(workers, slots)).toThrow("どちらか 1 つ");
  });

  it.each([
    ["x", "", "WORKERS"],
    ["", "-1", "SLOTS"],
  ])("数でない指定 WORKERS=%j SLOTS=%j を断る", (workers, slots, name) => {
    expect(() => slotCount(workers, slots)).toThrow(`${name} は 0 以上の整数`);
  });
});

describe("pullRequestNumbers", () => {
  // ----- 正常系 -----
  it("カンマ区切りの番号を、重なりを除いて読む", () => {
    expect(pullRequestNumbers("7,12,7")).toEqual([7, 12]);
  });

  // ----- 異常系 -----
  it.each(["", "7,", "#7", "0", "7 8"])("番号の並びでない %j を断る", (value) => {
    expect(() => pullRequestNumbers(value)).toThrow("PRS に");
  });
});

describe("requireOpen", () => {
  // ----- 正常系 -----
  it("すべて開いていれば、そのまま返す", () => {
    expect(requireOpen([pull(7), pull(8)])).toEqual([pull(7), pull(8)]);
  });

  // ----- 異常系 -----
  it("開いていない PR があれば、番号を挙げて断る", () => {
    const pulls = [pull(7), pull(8, { open: false }), pull(9, { open: false })];

    expect(() => requireOpen(pulls)).toThrow("#8, #9");
  });
});

describe("observe", () => {
  beforeEach(() => {
    vi.spyOn(LINGERING_JOBS, "has").mockImplementation((workflow) => workflow === TEST);
    vi.spyOn(LINGERING_JOBS, "get").mockImplementation((workflow) =>
      workflow === TEST ? "report" : undefined,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const reader = (runs: readonly Run[], ...unfinished: readonly string[]) => ({
    runs: async () => runs,
    run: vi.fn(async (id: number) => lint({ id })),
    behind: async () => 2,
    jobs: vi.fn(async () => [
      { name: "test-shard", finished: true },
      ...unfinished.map((name) => ({ name, finished: false })),
    ]),
  });

  // ----- 正常系 -----
  it("止めた run に、取り消しの後も残る job だけがあれば、その数を数える", async () => {
    const saved = held({ id: 1, workflow: TEST, attempt: 1 });

    expect(await observe(reader([run()], "report"), pull(7), saved)).toEqual({
      pull: pull(7),
      runs: [run()],
      doubtful: false,
      record: saved,
      lingering: new Map([[1, 1]]),
      behind: 2,
    });
  });

  it("止めた run でほかの job が動いていれば、残っているだけとは数えない", async () => {
    const saved = held({ id: 1, workflow: TEST, attempt: 1 });
    const subject = await observe(reader([run()], "report", "a11y"), pull(7), saved);

    expect(subject.lingering).toEqual(new Map());
  });

  it("止めた記録が無くても、残る job だけの run を数える", async () => {
    const subject = await observe(reader([run()], "report"), pull(7), null);

    expect(subject.lingering).toEqual(new Map([[1, 1]]));
  });

  it("止めた記録にあって一覧に無い run だけを、直接読んで足す", async () => {
    const source = reader([run()], "report");
    const subject = await observe(source, pull(7), both);

    expect(subject.runs).toEqual([run(), lint({})]);
    expect(source.run.mock.calls).toEqual([[2, HEAD]]);
  });

  it("止めた記録と食い違う run があれば、判定不能にする", async () => {
    const saved = held({ id: 1, workflow: TEST, attempt: 2 });
    const subject = await observe(reader([run()], "report"), pull(7), saved);

    expect(subject.doubtful).toBe(true);
  });

  it("止めた記録にある run がほかの PR のものと返れば、判定不能にする", async () => {
    const source = {
      ...reader([run()], "report"),
      run: async () => lint({ pullRequests: [8] }),
    };

    expect((await observe(source, pull(7), both)).doubtful).toBe(true);
  });

  it("同じ head にある、ほかの PR の run を除く", async () => {
    const other = run({ id: 2, pullRequests: [8] });
    const subject = await observe(reader([run(), other]), pull(7), null);

    expect(subject.runs).toEqual([run()]);
    expect(subject.doubtful).toBe(false);
  });

  it("どの PR のものか決められない run があれば、そう示す", async () => {
    const subject = await observe(reader([run({ pullRequests: [7, 8] })]), pull(7), null);

    expect(subject.doubtful).toBe(true);
  });

  it("前の head を止めた記録は使わない", async () => {
    const saved = { ...held({ id: 1, workflow: TEST, attempt: 1 }), head: { name: "a", sha: "c" } };

    expect((await observe(reader([run()], "report"), pull(7), saved)).record).toBeNull();
  });
});

describe("renderAssigned", () => {
  // ----- 正常系 -----
  it("CI が始まった順に並べ、枠と、超えた分を最後に始まった順に出す", () => {
    const subjects = [
      entry(7, { runs: [run(startedAt(3))] }),
      entry(8, { runs: [run(startedAt(1))] }),
      entry(9, { runs: [run(startedAt(2))] }),
    ];

    const lines = renderAssigned(subjects, 1, NOW).split("\n");

    expect(lines.filter((line) => line.startsWith("| #")).map((line) => line.slice(0, 4))).toEqual([
      "| #8",
      "| #9",
      "| #7",
    ]);
    expect(lines).toContain("枠 1 / 使用中 3 / 空き 0");
    expect(lines).toContain("止める対象: #7, #9");
  });

  it("同時に始まった PR は番号の順に、run の無い PR は最後に並べる", () => {
    const subjects = [entry(6, { runs: [] }), entry(9), entry(8)];
    const text = renderAssigned(subjects, 3, NOW);

    expect(text.match(/^\| #\d+/gm)).toEqual(["| #8", "| #9", "| #6"]);
  });

  it("枠 0 では、走っている PR をすべて止める対象にする", () => {
    expect(renderAssigned([entry(7)], 0, NOW)).toContain("止める対象: #7");
  });

  it("終わった PR は、赤でも枠を使わない", () => {
    const text = renderAssigned([entry(7, { runs: [run({ state: "failed" })] }), entry(8)], 3, NOW);

    expect(text).toContain("枠 3 / 使用中 1 / 空き 2");
    expect(text).toContain("止める対象: 無し");
  });

  it("ci-hold が断る PR は止める対象にせず、超えた分の本数を出す", () => {
    const auto = entry(8, {
      pull: pull(8, { autoMerge: true }),
      runs: [run(startedAt(2))],
    });
    const text = renderAssigned([entry(7), auto], 0, NOW);

    expect(text).toContain("止める対象: #7\n超えているが ci-hold で止められない: 1 本");
  });

  it("止められる PR で足りれば、止められない本数は出さない", () => {
    const auto = entry(8, { pull: pull(8, { autoMerge: true }), runs: [run(startedAt(2))] });
    const text = renderAssigned([entry(7), auto], 1, NOW);

    expect(text).toMatch(/止める対象: #7$/);
  });

  it("判定不能の PR があれば、その行の数も停止も出さず、使用中には数えず、空きも止める対象も言い切らない", () => {
    const text = renderAssigned([entry(7, { doubtful: true }), entry(8)], 1, NOW);

    expect(text).toContain("| #7 | aaaaaaaa | 判定不能 | ? | ? | ? | ? | ? | ? | ? | 最新 |");
    expect(text).toMatch(/枠 1 \/ 使用中 1 以上 \/ 空き 判定不能\n止める対象: 判定不能$/);
  });

  it("run が無い PR は、数を 0 と出さない", () => {
    expect(cellsOf(entry(7, { runs: [] }))?.slice(1, 7)).toEqual([
      "run 無し",
      "-",
      "-",
      "-",
      "-",
      "-",
    ]);
  });

  it("失敗した run があれば、同じ workflow の新しい成功があっても失敗と数える", () => {
    const runs = [run({ state: "failed" }), run({ id: 2, state: "passed", ...startedAt(5) })];
    const subject = entry(7, { runs });

    expect(cell(subject, "失敗")).toBe("1（a11y）");
    expect(cell(subject, "成功")).toBe("0");
  });

  it("止めた run は、同じ workflow の新しい run が成功していても、停止と出す", () => {
    const runs = [run({ state: "cancelled" }), run({ id: 2, state: "passed", ...startedAt(5) })];
    const record = held({ id: 1, workflow: TEST, attempt: 1 });

    expect(cell(entry(7, { runs, record }), "停止")).toBe("停止");
  });

  it("止めた run は、同じ workflow の新しい run が成功しても、再開するまで取り消しに数える", () => {
    const newer = run({ id: 9, state: "passed", ...startedAt(1) });
    const subject = entry(7, { runs: [a11y({}), newer], record: both });

    expect(cell(subject, "取り消し")).toBe("1（a11y）");
    expect(cell(subject, "成功")).toBe("0");
    expect(cell({ ...subject, record: null }, "取り消し")).toBe("0");
  });

  it("前の run が失敗していても、新しい run の取り消しを数える", () => {
    const runs = [run({ state: "failed" }), run({ id: 2, state: "cancelled", ...startedAt(5) })];
    const subject = entry(7, { runs });

    expect(cell(subject, "失敗")).toBe("1（a11y）");
    expect(cell(subject, "取り消し")).toBe("1（a11y）");
  });

  it.each([
    ["まだ走っている", "running", 119, "走行（一覧は未確定）"],
    ["もう終わった", "passed", 119, "終了（一覧は未確定）"],
    ["もう終わった", "passed", 120, "終了"],
  ] as const)("%s PR（%s）を、CI が始まって %i 秒で読んだとき", (_, state, seconds, expected) => {
    const now = Date.parse("2026-01-01T00:00:00Z") + seconds * 1000;
    const text = renderAssigned([entry(7, { runs: [run({ state })] })], 3, now);

    expect(text).toContain(`| aaaaaaaa | ${expected} |`);
  });

  it("結論ごとの数と、失敗と取り消しの名前を出す", () => {
    const runs = (["passed", "skipped", "failed", "cancelled", "waiting"] as const).map(
      (state, id) => run({ id, state, workflow: `.github/workflows/${state}.yaml` }),
    );

    expect(cellsOf(entry(7, { runs, behind: 4 }))).toEqual([
      "aaaaaaaa",
      "待ち",
      "1",
      "1",
      "1（failed）",
      "1（cancelled）",
      "1",
      "無し",
      "0",
      "遅れ（4）",
    ]);
  });

  it.each([
    ["走っている run がある", [run(), run({ id: 2, state: "waiting" })], "走行"],
    ["待っている run だけ", [run({ state: "waiting" })], "待ち"],
    ["すべて終わった", [run({ state: "passed" })], "終了"],
    ["止められない配信だけが残る", [run({ workflow: DEPLOY })], "終了"],
    ["run が無い", [], "run 無し"],
  ])("%s PR の実行を示す", (_, runs, expected) => {
    expect(cell(entry(7, { runs }), "実行")).toBe(expected);
  });

  it.each([
    ["clean", 0, "最新"],
    ["clean", 1, "遅れ（1）"],
    ["conflicting", 1, "衝突"],
    ["undecided", 0, "判定中"],
  ] as const)(
    "mergeability が %s で遅れが %i なら、base を %s と示す",
    (mergeability, behind, expected) => {
      expect(cell(entry(7, { pull: pull(7, { mergeability }), behind }), "base")).toBe(expected);
    },
  );

  it.each([
    ["すべて取り消された", [a11y({}), lint({})], "停止"],
    ["まだ動いている run がある", [a11y({}), lint({ state: "running" })], "一部停止"],
    [
      "片方だけ次の試行が動いている",
      [a11y({}), lint({ state: "running", attempt: 2 })],
      "一部再開",
    ],
    ["片方だけ次の試行が終わった", [a11y({}), lint({ state: "passed", attempt: 2 })], "一部再開"],
    ["片方だけ一覧から消えた", [a11y({})], "停止"],
    [
      "すべて次の試行になった",
      [a11y({ attempt: 2 }), lint({ state: "passed", attempt: 2 })],
      "無し",
    ],
    ["取り消しの前に終わっていた", [a11y({ state: "passed" }), lint({ state: "failed" })], "無し"],
  ])("止めた PR の run が %s とき、停止の列に示す", (_, runs, expected) => {
    expect(cell(entry(7, { runs, record: both }), "停止")).toBe(expected);
  });

  it("残っているだけの job は、枠に数えずに本数を出す", () => {
    const subject = entry(7, {
      runs: [a11y({ state: "waiting" }), lint({})],
      record: both,
      lingering: new Map([[1, 1]]),
    });

    expect(cellsOf(subject)).toEqual([
      "aaaaaaaa",
      "終了",
      "0",
      "0",
      "0",
      "1（lint）",
      "1",
      "停止",
      "1",
      "最新",
    ]);
    expect(renderAssigned([subject], 3, NOW)).toContain("使用中 0");
  });
});

describe("renderOthers", () => {
  // ----- 正常系 -----
  it("担当でない PR を、CI が始まった順に並べ、枠は出さない", () => {
    const text = renderOthers([entry(8, { runs: [run(startedAt(3))] }), entry(9)], NOW);

    expect(text).toContain("ほかの開いている PR");
    expect(text.match(/^\| #\d+/gm)).toEqual(["| #9", "| #8"]);
    expect(text).not.toContain("使用中");
  });
});
