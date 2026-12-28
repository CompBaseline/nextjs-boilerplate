import { describe, expect, it } from "vitest";

import {
  judgeMeasurements,
  type LabelChange,
  MEASUREMENTS,
  type MeasurementRequest,
  parseChangesPage,
  parseLabels,
  readRequests,
  wasAsked,
} from "./measurements";
import type { Run } from "./runs";

const PULL_REQUEST = 42;
const A11Y = ".github/workflows/a11y.yaml";
const LIGHTHOUSE = ".github/workflows/lighthouse.yaml";

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 1,
    workflowId: 7,
    runNumber: 1,
    attempt: 1,
    suiteId: 1,
    event: "pull_request",
    createdAt: 100,
    name: "Accessibility",
    path: A11Y,
    conclusion: "success",
    pullRequests: [PULL_REQUEST],
    ...overrides,
  };
}

const SELF = run({ id: 100, workflowId: 9, path: ".github/workflows/label-gate.yaml" });

function request(overrides: Partial<MeasurementRequest> = {}): MeasurementRequest {
  return {
    label: "run-a11y",
    workflow: A11Y,
    attached: true,
    since: 100,
    ...overrides,
  };
}

function change(label: string, attached: boolean, at: number): LabelChange {
  return { label, attached, at };
}

describe("parseLabels", () => {
  // --- 正常系 -------------------------------------------------------

  it("名前を小文字にそろえて読む", () => {
    expect(parseLabels('[{"name":"Run-A11y"},{"name":"chore"}]')).toEqual(["run-a11y", "chore"]);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["配列でない", "{}", "ラベルの一覧 が配列として読めません"],
    ["名前が無い", "[{}]", "name が文字列として読めません"],
  ])("%s応答は例外にする", (_name, body, message) => {
    expect(() => parseLabels(body)).toThrow(message);
  });
});

describe("parseChangesPage", () => {
  const at = "2026-01-01T00:00:00Z";

  // --- 正常系 -------------------------------------------------------

  it("付け外しだけを取り出し、件数はほかの出来事も数える", () => {
    const events = [
      { event: "labeled", label: { name: "Run-A11y" }, created_at: at },
      { event: "renamed" },
      { event: "unlabeled", label: { name: "run-a11y" }, created_at: at },
    ];

    expect(parseChangesPage(JSON.stringify(events))).toEqual({
      size: 3,
      changes: [
        change("run-a11y", true, Date.UTC(2026, 0, 1)),
        change("run-a11y", false, Date.UTC(2026, 0, 1)),
      ],
    });
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["配列でない", {}, "出来事の一覧 が配列"],
    ["ラベルが無い", [{ event: "labeled", created_at: at }], "label が object"],
    ["時刻が無い", [{ event: "labeled", label: { name: "x" } }], "created_at が文字列"],
  ])("%s応答は例外にする", (_name, body, message) => {
    expect(() => parseChangesPage(JSON.stringify(body))).toThrow(message);
  });
});

describe("readRequests", () => {
  const a11y = (labels: string[], changes: LabelChange[]): MeasurementRequest | undefined =>
    readRequests(labels, changes)[0];

  // --- 正常系 -------------------------------------------------------

  it("計測を始めるラベルの全部について答える", () => {
    expect(readRequests([], []).map(({ label, workflow }) => [label, workflow])).toEqual([
      ...MEASUREMENTS,
    ]);
  });

  it("付いているラベルには、最後に付いた時刻を添える", () => {
    const changes = [
      change("run-a11y", true, 1),
      change("run-a11y", false, 2),
      change("run-a11y", true, 3),
      change("run-lighthouse", true, 4),
      change("chore", true, 5),
    ];

    expect(readRequests(["run-a11y", "run-lighthouse"], changes)).toEqual([
      request({ since: 3 }),
      request({ label: "run-lighthouse", workflow: LIGHTHOUSE, since: 4 }),
    ]);
  });

  it("外れたラベルにも、最後に付いた時刻を添える", () => {
    const changes = [change("run-a11y", true, 1), change("run-a11y", false, 2)];

    expect(a11y([], changes)).toEqual(request({ attached: false, since: 1 }));
  });

  it("付いたことのないラベルには、時刻を付けない", () => {
    expect(a11y([], [])).toEqual(request({ attached: false, since: null }));
  });

  // --- 異常系 -------------------------------------------------------

  it("付いているのに、付けた記録が無ければ、時刻が分からないものとする", () => {
    expect(a11y(["run-a11y"], [])).toMatchObject({ attached: true, since: null });
  });

  it("付いているのに、記録では外れていれば、前に付いた時刻を使わない", () => {
    const changes = [change("run-a11y", true, 1), change("run-a11y", false, 2)];

    expect(a11y(["run-a11y"], changes)).toMatchObject({ attached: true, since: null });
  });
});

describe("wasAsked", () => {
  // --- 正常系 -------------------------------------------------------

  it.each([
    ["付いている", request(), true],
    ["付いているが、時刻が分からない", request({ since: null }), true],
    ["外れた", request({ attached: false }), true],
    ["付いたことがない", request({ attached: false, since: null }), false],
  ])("ラベルが%sとき", (_name, asked, expected) => {
    expect(wasAsked(asked)).toBe(expected);
  });
});

describe("judgeMeasurements", () => {
  const judge = (runs: Run[], ...requests: MeasurementRequest[]) => {
    const all = [SELF, ...runs];
    const { failed, pending, missing } = judgeMeasurements(all, SELF, PULL_REQUEST, requests);
    return { failed, pending, missing };
  };
  const CLEAR = { failed: [], pending: [], missing: [] };
  const detached = request({ attached: false, since: 100 });

  // --- 正常系 -------------------------------------------------------

  it.each([
    ["同じ時刻に", 100],
    ["後に", 101],
  ])("ラベルが付いたのと%s作られた計測が通っていれば、待つものは無い", (_name, createdAt) => {
    expect(judge([run({ createdAt })], request())).toEqual(CLEAR);
  });

  it("fork の PR のように、PR に結び付いていない計測も、答えとして数える", () => {
    expect(judge([run({ pullRequests: [] })], request())).toEqual(CLEAR);
  });

  it("workflow のパスに ref が付いていても、計測と見分ける", () => {
    expect(judge([run({ path: `${A11Y}@refs/pull/42/merge` })], request())).toEqual(CLEAR);
  });

  it("ラベルが無ければ、頼まれていない計測を待たない", () => {
    const quiet = request({ attached: false, since: null });

    expect(judge([run({ conclusion: null })], quiet)).toEqual(CLEAR);
  });

  it.each([
    ["頼まれていて、後の計測が通っていても", request()],
    ["頼まれていて、答える計測がまだ無くても", request({ since: 9_999 })],
    ["頼まれていなくても", request({ attached: false, since: null })],
  ])("再実行を取り消した計測は、%s赤と数える", (_name, asked) => {
    const retried = run({ conclusion: "cancelled", attempt: 2 });
    const newer = run({ id: 2, runNumber: 2 });

    expect(judge([newer, retried], asked).failed).toEqual([retried]);
  });

  it("頼まれていなくても、再実行した計測だけは終わるまで待つ", () => {
    const first = run({ conclusion: null });
    const retried = run({ id: 2, runNumber: 2, conclusion: null, attempt: 2 });

    expect(judge([retried, first], request({ attached: false, since: null }))).toEqual({
      ...CLEAR,
      pending: [retried],
    });
  });

  it("譲った相手がまだ終わっていなければ、相手だけを待つ", () => {
    const cancelled = run({ conclusion: "cancelled", pullRequests: [] });
    const newer = run({ id: 2, runNumber: 2, conclusion: null, pullRequests: [] });

    expect(judge([newer, cancelled], request())).toEqual({ ...CLEAR, pending: [newer] });
  });

  it.each([
    ["ラベルが付いていても", request()],
    ["ラベルが無くても", request({ attached: false, since: null })],
  ])("%s、この PR の計測だけを、判定に使ったものとして挙げる", (_name, asked) => {
    const own = run();
    const lint = run({ id: 2, path: ".github/workflows/lint.yaml" });
    const other = run({ id: 3, pullRequests: [99] });

    expect(judgeMeasurements([own, lint, other], SELF, PULL_REQUEST, [asked]).judged).toEqual([
      own,
    ]);
  });

  it("ほかの workflow の失敗は見ない", () => {
    const lint = run({ path: ".github/workflows/lint.yaml", conclusion: "failure" });

    expect(judge([run(), lint], request())).toEqual(CLEAR);
  });

  it.each([
    ["PR に結び付いた", [PULL_REQUEST]],
    ["fork の PR のように、PR に結び付いていない", []],
  ])("%s計測が後の計測に場所を譲った取り消しは、赤と数えない", (_name, pullRequests) => {
    const cancelled = run({ conclusion: "cancelled", pullRequests });
    const newer = run({ id: 2, runNumber: 2, pullRequests });

    expect(judge([newer, cancelled], request())).toEqual(CLEAR);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["1 つも無い", []],
    ["ラベルが付く前のものしか無い", [run({ createdAt: 99 })]],
    ["別の PR のものしか無い", [run({ pullRequests: [99] })]],
    ["別の計測のものしか無い", [run({ path: LIGHTHOUSE })]],
  ])("ラベルの計測が%sなら、外れた後も、そのラベルを挙げる", (_name, runs) => {
    for (const asked of [request(), detached]) {
      expect(judge(runs, asked)).toEqual({ ...CLEAR, missing: ["run-a11y"] });
    }
  });

  it("答える計測がまだ無い間は、前の計測の取り消しだけを赤と数えない", () => {
    const cancelled = run({ createdAt: 99, conclusion: "cancelled" });
    const failed = run({ id: 2, createdAt: 99, conclusion: "failure" });

    expect(judge([cancelled, failed], request())).toEqual({
      failed: [failed],
      pending: [],
      missing: ["run-a11y"],
    });
  });

  it.each([
    ["ほかに無ければ", []],
    ["後の計測も取り消されていれば", [run({ id: 2, runNumber: 2, conclusion: "cancelled" })]],
    ["前の計測しか通っていなければ", [run({ id: 2, runNumber: 0 })]],
    ["後の計測が別の PR のものなら", [run({ id: 2, runNumber: 2, pullRequests: [99] })]],
  ])("答える計測の取り消しは、%s、赤と数える", (_name, others) => {
    const cancelled = run({ conclusion: "cancelled", pullRequests: [] });

    expect(judge([cancelled, ...others], request()).failed).toContainEqual(cancelled);
  });

  it("ラベルが付いた時刻が分からなければ、計測があっても、そのラベルを挙げる", () => {
    expect(judge([run()], request({ since: null })).missing).toEqual(["run-a11y"]);
  });

  it.each([
    ["付いている", request()],
    ["外れた", detached],
  ])("ラベルが%sとき、付く前に作られた計測も待つ", (_name, asked) => {
    const earlier = run({ createdAt: 99, conclusion: null });

    expect(judge([run({ id: 2 }), earlier], asked).pending).toEqual([earlier]);
  });

  it.each([
    ["付いている", request()],
    ["外れた", detached],
    ["付いたことがない", request({ attached: false, since: null })],
  ])("ラベルが%sときも、落ちた計測は、後の計測が通っていても赤と数える", (_name, asked) => {
    const failed = run({ conclusion: "failure" });

    expect(judge([run({ id: 2, runNumber: 2 }), failed], asked).failed).toEqual([failed]);
  });

  it.each([
    ["failed", "failure"],
    ["pending", null],
  ] as const)("2 つの計測が同時に %s なら、両方を挙げる", (kind, conclusion) => {
    const lighthouse = request({ label: "run-lighthouse", workflow: LIGHTHOUSE });
    const both = [run({ conclusion }), run({ id: 2, workflowId: 8, path: LIGHTHOUSE, conclusion })];

    expect(judge(both, request(), lighthouse)).toEqual({ ...CLEAR, [kind]: both });
  });

  it("2 つの計測がどちらもまだ無ければ、両方のラベルを挙げる", () => {
    const lighthouse = request({ label: "run-lighthouse", workflow: LIGHTHOUSE });

    expect(judge([], request(), lighthouse).missing).toEqual(["run-a11y", "run-lighthouse"]);
  });

  it("2 つのラベルを、それぞれの計測で見る", () => {
    const lighthouse = request({ label: "run-lighthouse", workflow: LIGHTHOUSE });
    const failed = run({ id: 2, workflowId: 8, path: LIGHTHOUSE, conclusion: "failure" });
    const running = run({ conclusion: null });

    expect(judge([running, failed], request(), lighthouse)).toEqual({
      failed: [failed],
      pending: [running],
      missing: [],
    });
  });
});
