import { describe, expect, it } from "vitest";

import {
  judgeMeasurements,
  type LabelChange,
  MEASUREMENTS,
  type MeasurementRequest,
  parseChangesPage,
  parseLabels,
  readRequests,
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
    until: null,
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

  it("外れたラベルには、付いてから外れるまでの時刻を添える", () => {
    const changes = [change("run-a11y", true, 1), change("run-a11y", false, 2)];

    expect(a11y([], changes)).toEqual(request({ attached: false, since: 1, until: 2 }));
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

describe("judgeMeasurements", () => {
  const judge = (runs: Run[], ...requests: MeasurementRequest[]) =>
    judgeMeasurements([SELF, ...runs], SELF, PULL_REQUEST, requests);
  const CLEAR = { failed: [], pending: [], missing: [] };
  const detached = request({ attached: false, since: 100, until: 200 });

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

  it("ラベルが無ければ、頼まれていない計測を待たない", () => {
    const quiet = request({ attached: false, since: null });

    expect(judge([run({ conclusion: null })], quiet)).toEqual(CLEAR);
  });

  it("ラベルが外れた後に作られた計測は待たない", () => {
    expect(judge([run({ createdAt: 201, conclusion: null })], detached)).toEqual(CLEAR);
  });

  it("ほかの workflow の失敗は見ない", () => {
    const lint = run({ path: ".github/workflows/lint.yaml", conclusion: "failure" });

    expect(judge([run(), lint], request())).toEqual(CLEAR);
  });

  it("後の計測に場所を譲った取り消しは、赤と数えない", () => {
    const cancelled = run({ conclusion: "cancelled" });
    const newer = run({ id: 2, runNumber: 2 });

    expect(judge([newer, cancelled], request())).toEqual(CLEAR);
  });

  // --- 異常系 -------------------------------------------------------

  it.each([
    ["1 つも無い", []],
    ["ラベルが付く前のものしか無い", [run({ createdAt: 99 })]],
    ["別の PR のものしか無い", [run({ pullRequests: [99] })]],
    ["別の計測のものしか無い", [run({ path: LIGHTHOUSE })]],
  ])("ラベルの計測が%sなら、そのラベルを挙げる", (_name, runs) => {
    expect(judge(runs, request())).toEqual({ ...CLEAR, missing: ["run-a11y"] });
  });

  it("ラベルが付いた時刻が分からなければ、計測があっても、そのラベルを挙げる", () => {
    expect(judge([run()], request({ since: null })).missing).toEqual(["run-a11y"]);
  });

  it("ラベルが付いていれば、前に始まった計測も待つ", () => {
    const earlier = run({ createdAt: 99, conclusion: null });

    expect(judge([run({ id: 2 }), earlier], request()).pending).toEqual([earlier]);
  });

  it.each([100, 200])("ラベルが付いている間に作られた計測は、外れた後も待つ: %d", (createdAt) => {
    const running = run({ createdAt, conclusion: null });

    expect(judge([running], detached).pending).toEqual([running]);
  });

  it.each([
    ["付いている", request()],
    ["外れた", detached],
    ["付いたことがない", request({ attached: false, since: null })],
  ])("ラベルが%sときも、落ちた計測は、後の計測が通っていても赤と数える", (_name, asked) => {
    const failed = run({ conclusion: "failure" });

    expect(judge([run({ id: 2, runNumber: 2 }), failed], asked).failed).toEqual([failed]);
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
