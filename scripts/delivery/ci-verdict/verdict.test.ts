import { describe, expect, it } from "vitest";

import type { PullRequest, Run } from "../../lib/actions-runs";
import type { Check, Evidence, Reading } from "./answers";
import { pullRequestNumber, verdictOf } from "./verdict";

const APPROVAL_WORKFLOW = ".github/workflows/baseline-approval.yaml";

const HEAD = "a".repeat(40);
const MERGE = "c".repeat(40);
const NOW = Date.parse("2026-01-01T01:00:00Z");

const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 7,
  open: true,
  fork: false,
  mine: true,
  mergeability: "clean",
  autoMerge: false,
  head: { name: "feature/a", sha: HEAD },
  base: { name: "release/v1.0.0", sha: "b".repeat(40) },
  ...over,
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

const reading = (over: Partial<Reading> = {}): Reading => ({
  pull: pull(),
  mergeCommit: MERGE,
  behind: 0,
  runs: [run()],
  unowned: [],
  checks: [check()],
  statuses: [{ context: "外のサービス", state: "success" }],
  stale: [],
  unresolved: 0,
  ...over,
});

const judge = (over: Partial<Reading> = {}, evidence: Partial<Evidence> = {}) =>
  verdictOf(
    {
      reading: reading(over),
      later: reading(over),
      unreported: [],
      judged: true,
      unconfirmed: [],
      ...evidence,
    },
    NOW,
  );

describe("pullRequestNumber", () => {
  // ----- 正常系 -----
  it("番号を読む", () => {
    expect(pullRequestNumber("1071")).toBe(1071);
  });

  // ----- 異常系 -----
  it.each(["", "0", "#7", "7,8", "-1", "1.5"])("番号 1 つでなければ断る（%j）", (value) => {
    expect(() => pullRequestNumber(value)).toThrow("PR に、番号を 1 つ渡してください");
  });
});

describe("verdictOf", () => {
  // ----- 正常系 -----
  it("すべて通っていれば、確かめた head を添えて可と答える", () => {
    expect(judge()).toEqual({ head: HEAD, reasons: [], skipped: [] });
  });

  it("検査も commit status も無くても、run が通っていれば可と答える", () => {
    expect(judge({ checks: [], statuses: [] }).reasons).toEqual([]);
  });

  it("飛ばされた run と検査は、名前だけを挙げて可と答える", () => {
    const { reasons, skipped } = judge({
      runs: [run(), run({ id: 2, workflow: ".github/workflows/vrt.yaml", state: "skipped" })],
      checks: [
        check({ app: "外の app", name: "外の検査", state: "skipped", conclusion: "skipped" }),
      ],
    });

    expect(reasons).toEqual([]);
    expect(skipped).toEqual(["vrt", "外の検査"]);
  });

  it.each([APPROVAL_WORKFLOW, ".github/workflows/label-gate.yaml"])(
    "%s は、いちばん新しい run が通っていれば可と答える",
    (workflow) => {
      const runs = [
        run({ workflow, state: "failed" }),
        run({ workflow, id: 2, createdAt: "2026-01-01T00:10:00Z" }),
      ];

      expect(judge({ runs }).reasons).toEqual([]);
    },
  );

  it.each([APPROVAL_WORKFLOW, ".github/workflows/label-gate.yaml"])(
    "%s は、古い run が通っていても、いちばん新しい run が落ちていれば不可と答える",
    (workflow) => {
      const runs = [
        run({ workflow }),
        run({ workflow, id: 2, state: "failed", createdAt: "2026-01-01T00:10:00Z" }),
      ];

      expect(judge({ runs }).reasons).toEqual([expect.stringContaining("2")]);
    },
  );

  it("code scanning でない検査は、中立でも注釈があっても可と答える", () => {
    const checks = [check({ app: "外の app", conclusion: "neutral", annotations: 3 })];

    expect(judge({ checks }).reasons).toEqual([]);
  });

  it("run が出そろう 2 分が過ぎていれば可と答える", () => {
    expect(judge({ runs: [run({ createdAt: "2026-01-01T00:58:00Z" })] }).reasons).toEqual([]);
  });

  // ----- 異常系 -----
  it.each<[string, Partial<Reading>]>([
    ["#7 は閉じています", { pull: pull({ open: false }) }],
    ["base と衝突しています", { pull: pull({ mergeability: "conflicting" }) }],
    [
      "base へ merge した結果を、GitHub がまだ計算しています",
      { pull: pull({ mergeability: "undecided" }) },
    ],
    ["base へ merge した結果を、GitHub がまだ計算しています", { mergeCommit: null }],
    ["一覧では終わった run に、終わっていない検査があります: test（run 1）", { stale: [run()] }],
    ["未解決の会話があります: 3 件", { unresolved: 3 }],
    ["base より 2 コミット遅れています", { behind: 2 }],
    ["run がまだありません", { runs: [] }],
    [
      "いちばん新しい run が作られてから 2 分たっていないので、run が出そろっていません",
      { runs: [run({ createdAt: "2026-01-01T00:58:01Z" })] },
    ],
    [
      "どの PR の run か決められません: e2e（run 9）",
      {
        unowned: [run({ id: 9, workflow: ".github/workflows/e2e.yaml", pullRequests: [7, 8] })],
      },
    ],
    [
      "どの PR の run か決められません: test（run 9）",
      { runs: [], unowned: [run({ id: 9, pullRequests: [] })] },
    ],
    ["未完了: test（run 1）", { runs: [run({ state: "running" })] }],
    ["未完了: test（run 1）", { runs: [run({ state: "waiting" })] }],
    [
      "失敗: test（run 1）。消すには、再実行するか、新しい commit を積みます",
      { runs: [run({ state: "failed" }), run({ id: 2, createdAt: "2026-01-01T00:10:00Z" })] },
    ],
    [
      "取り消し: test（run 1）。消すには、再実行するか、新しい commit を積みます",
      { runs: [run({ state: "cancelled" }), run({ id: 2, createdAt: "2026-01-01T00:10:00Z" })] },
    ],
    [
      "失敗: baseline-approval（run 2）。消すには、再実行するか、新しい commit を積みます",
      {
        runs: [
          run({ workflow: APPROVAL_WORKFLOW }),
          run({
            id: 2,
            workflow: APPROVAL_WORKFLOW,
            state: "failed",
            createdAt: "2026-01-01T00:10:00Z",
          }),
        ],
      },
    ],
    ["新しい指摘があります: CodeQL（2 件）", { checks: [check({ annotations: 2 })] }],
    [
      "走査の結果を処理できていません: CodeQL（neutral）",
      { checks: [check({ conclusion: "neutral" })] },
    ],
    [
      "未完了: CodeQL（github-advanced-security）",
      { checks: [check({ state: "running", conclusion: null })] },
    ],
    [
      "失敗: 外の検査（外の app）",
      { checks: [check({ app: "外の app", name: "外の検査", state: "failed" })] },
    ],
    [
      "commit status が通っていません: 外のサービス（pending）",
      { statuses: [{ context: "外のサービス", state: "pending" }] },
    ],
  ])("%s", (reason, over) => {
    expect(judge(over).reasons).toEqual([reason]);
  });

  it("base を変えた後の結果は、確かめ直すまで認めず、走らせ直し方を 1 行で添える", () => {
    expect(judge({}, { judged: false }).reasons).toEqual([
      "CI が、いまの base に対して調べた結果ではありません。base を取り込むか commit を足して、CI を走らせ直してください",
    ]);
  });

  it("走っていない検査が、走らなくてよいと確かめられなければ、不可と答える", () => {
    expect(judge({}, { unconfirmed: ["test"] }).reasons).toEqual([
      "検査が走っておらず、走らなくてよいと確かめられません: test",
    ]);
  });

  it("走査をしたのに、結果の検査が無いか報告を送っていない道具を、名前で挙げる", () => {
    expect(judge({}, { unreported: ["CodeQL"] }).reasons).toEqual([
      "走査をしたのに、結果の検査が無いか、報告を送っていません: CodeQL",
    ]);
  });

  it.each<[string, Partial<Reading>]>([
    ["base の先頭", { pull: pull({ base: { name: "release/v1.0.0", sha: "d".repeat(40) } }) }],
    ["試しの merge commit", { mergeCommit: "d".repeat(40) }],
    ["run", { runs: [run({ attempt: 2 })] }],
    ["検査", { checks: [check({ state: "failed", conclusion: "failure" })] }],
    ["commit status", { statuses: [{ context: "外のサービス", state: "failure" }] }],
    ["会話", { unresolved: 1 }],
  ])("読んでいる間に%sが変われば、不可と答える", (_, changed) => {
    expect(judge({}, { later: reading(changed) }).reasons).toEqual([
      "読んでいる間に、PR か run か検査か会話が変わりました。もう一度走らせてください",
    ]);
  });

  it("理由が重なれば、すべて挙げる", () => {
    const { reasons } = judge(
      { behind: 1, runs: [run({ state: "failed" })], checks: [check({ annotations: 1 })] },
      { unreported: ["Bearer"] },
    );

    expect(reasons).toHaveLength(4);
  });
});
