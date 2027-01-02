import { describe, expect, it } from "vitest";

import { CI_WORKFLOW, type Run, type RunState } from "../../lib/actions-runs";
import { baseMark } from "../../lib/judged-base";
import { INHERITED } from "./checks";
import { confirmInheritance } from "./confirm";
import type { Commit, RunJobs, Source } from "./github";

const HEAD = "a".repeat(40);
const PARENT = "b".repeat(40);
const TIP = "c".repeat(40);
const MERGE = "f".repeat(40);
const SUBJECT = { head: HEAD, base: "release/v1.0.0", baseSha: TIP, pull: 7 };
const EVERY = INHERITED.map(({ id }) => id);

const RETAKE: Commit = {
  parents: [PARENT],
  files: [{ path: "baseline/images", status: "modified" }],
};
const TRIAL: Commit = { parents: [TIP, PARENT], files: [] };

const run = (over: Partial<Run> = {}): Run => ({
  id: 1,
  head: PARENT,
  workflow: CI_WORKFLOW,
  state: "failed",
  attempt: 1,
  createdAt: "2026-01-01T00:00:00Z",
  pullRequests: [7],
  ...over,
});
const other = (state: RunState, workflow = "lighthouse"): Run =>
  run({ id: 2, workflow: `.github/workflows/${workflow}.yaml`, state });

type Ran = { readonly name: string; readonly state: RunState; readonly steps: readonly string[] };

const RAN: readonly Ran[] = [
  { name: "static", state: "passed", steps: [baseMark(SUBJECT.baseSha), `Judged merge ${MERGE}`] },
  { name: "report", state: "skipped", steps: [] },
  ...INHERITED.flatMap(({ machines, steps, verdict }): readonly Ran[] => [
    ...machines.map((name): Ran => ({ name, state: "passed", steps })),
    ...(machines.includes(verdict) ? [] : [{ name: verdict, state: "passed", steps: [] } as const]),
  ]),
];

const jobs = (ran: readonly Ran[]): RunJobs => ({
  finished: ran.map(({ name, state, steps }) => ({
    name,
    succeeded: state === "passed",
    steps: steps.map((step) => ({ name: step, succeeded: true })),
  })),
  states: ran.map(({ name, state }) => ({ name, state })),
});
const plus = (name: string, state: RunState): RunJobs => jobs([...RAN, { name, state, steps: [] }]);

const source = (over: Partial<Source> = {}): Source => ({
  commit: async (sha) => (sha === MERGE ? TRIAL : RETAKE),
  kind: async () => "submodule",
  tip: async () => TIP,
  behind: async () => 0,
  runs: async () => [run(), other("passed")],
  verifyExternal: async () => {},
  jobs: async () => jobs(RAN),
  ...over,
});

const inherited = async (over: Partial<Source> = {}): Promise<readonly string[]> =>
  (await confirmInheritance(source(over), SUBJECT)).ids;

describe("confirmInheritance", () => {
  // ----- 引き継ぐとき -----
  it("差分が基準画像だけで、直前の commit で通っていれば、全部を引き継ぐ", async () => {
    expect(EVERY).not.toEqual([]);
    expect(await inherited()).toEqual(EVERY);
  });

  it("いまの base の先頭と、直前の commit を比べ、その run と job を読む", async () => {
    const asked: unknown[] = [];
    await inherited({
      commit: async (sha) => {
        asked.push(sha);
        return sha === MERGE ? TRIAL : RETAKE;
      },
      kind: async (...place) => {
        asked.push(place);
        return "submodule";
      },
      tip: async (branch) => {
        asked.push(branch);
        return TIP;
      },
      behind: async (...pair) => {
        asked.push(pair);
        return 0;
      },
      runs: async (sha) => {
        asked.push(sha);
        return [run({ id: 5 })];
      },
      jobs: async (id, attempt) => {
        asked.push([id, attempt]);
        return jobs(RAN);
      },
      verifyExternal: async (sha) => {
        asked.push(sha);
      },
    });

    expect(asked).toEqual([
      HEAD,
      ["baseline/images", PARENT],
      ["baseline/images", HEAD],
      SUBJECT.base,
      [TIP, PARENT],
      PARENT,
      [5, 1],
      MERGE,
      MERGE,
      PARENT,
      SUBJECT.base,
    ]);
  });

  it.each(["vrt / vrt", "vrt / vrt-shard (1)", "e2e / e2e", "ci-gate"])(
    "%s は、直前の commit で落ちていてもよい",
    async (name) => {
      expect(await inherited({ jobs: async () => plus(name, "failed") })).toEqual(EVERY);
    },
  );

  it.each(["baseline-approval", "label-gate"])(
    "%s は、直前の commit で落ちていてもよい",
    async (workflow) => {
      expect(await inherited({ runs: async () => [run(), other("failed", workflow)] })).toEqual(
        EVERY,
      );
    },
  );

  it("直前の commit で走らなかった検査があれば、どれも引き継がない", async () => {
    const ran = RAN.filter(({ name }) => !name.startsWith("dast"));

    expect(
      await inherited({
        jobs: async () => jobs([...ran, { name: "dast", state: "skipped", steps: [] }]),
      }),
    ).toEqual([]);
  });

  it.each(
    INHERITED.flatMap(({ id, machines, steps }) =>
      machines.flatMap((name) => steps.map((step) => ({ id, name, step }))),
    ),
  )("$name で「$step」が成功していなければ、どれも引き継がない", async ({ name, step }) => {
    const ran = RAN.map((job) =>
      job.name === name ? { ...job, steps: job.steps.filter((each) => each !== step) } : job,
    );

    expect(await inherited({ jobs: async () => jobs(ran) })).toEqual([]);
  });

  // ----- 引き継がないとき -----
  it.each<[string, Partial<Commit>]>([
    ["親が 2 つある", { parents: [PARENT, TIP] }],
    ["親が無い", { parents: [] }],
    ["差分が無い", { files: [] }],
    [
      "基準画像のほかにも差分がある",
      { files: [...RETAKE.files, { path: "README.md", status: "modified" }] },
    ],
    ["差分がほかのファイルだけの", { files: [{ path: "src/a.ts", status: "modified" }] }],
    ["基準画像の置き場を消した", { files: [{ path: "baseline/images", status: "removed" }] }],
    [
      "置き場の中のファイルを変えた",
      { files: [{ path: "baseline/images/a", status: "modified" }] },
    ],
  ])("%s commit では、1 つも引き継がない", async (_, over) => {
    expect(await inherited({ commit: async () => ({ ...RETAKE, ...over }) })).toEqual([]);
  });

  it.each<[string, Partial<Source>]>([
    [
      "直前の commit で、置き場がサブモジュールではない",
      { kind: async (_, commit) => (commit === PARENT ? "file" : "submodule") },
    ],
    [
      "最新の commit で、置き場がサブモジュールではない",
      { kind: async (_, commit) => (commit === HEAD ? "file" : "submodule") },
    ],
    ["直前の commit が base から遅れている", { behind: async () => 1 }],
    ["base が移動した", { tip: async () => "d".repeat(40) }],
    ["CI が未完了", { runs: async () => [run({ state: "running" })] }],
    ["run が 1 つも無い", { runs: async () => [] }],
    ["CI の run が無い", { runs: async () => [other("passed")] }],
    ["CI の run が 2 つある", { runs: async () => [run(), run({ id: 3 })] }],
    ["run がほかの PR のもの", { runs: async () => [run({ pullRequests: [8] })] }],
    [
      "どの PR のものか分からない run がある",
      { runs: async () => [run(), { ...other("passed"), pullRequests: [] }] },
    ],
    ...(["failed", "cancelled", "running", "waiting"] as const).flatMap(
      (state): [string, Partial<Source>][] => [
        [`ほかの workflow が ${state} の`, { runs: async () => [run(), other(state)] }],
        [`CI のほかの job が ${state} の`, { jobs: async () => plus("sonarcloud / a", state) }],
      ],
    ),
    [
      "ほかの base と合わせた木を調べていた",
      {
        jobs: async () =>
          jobs([
            { name: "static", state: "passed", steps: [baseMark("d".repeat(40))] },
            ...RAN.slice(1),
          ]),
      },
    ],
    [
      "どの base を調べたか残っていない",
      { jobs: async () => jobs([{ name: "static", state: "passed", steps: [] }, ...RAN.slice(1)]) },
    ],
    [
      "static が落ちた",
      {
        jobs: async () =>
          jobs([
            { name: "static", state: "failed", steps: [baseMark(SUBJECT.baseSha)] },
            ...RAN.slice(1),
          ]),
      },
    ],
  ])("%sときは、1 つも引き継がない", async (_, over) => {
    expect(await inherited(over)).toEqual([]);
  });

  it("読んでいる間に run が変われば、1 つも引き継がない", async () => {
    let attempt = 0;
    const runs = async () => {
      attempt += 1;
      return [run({ attempt })];
    };

    expect(await inherited({ runs })).toEqual([]);
  });

  it("読んでいる間に base の先頭が変われば、1 つも引き継がない", async () => {
    let tip = TIP;
    expect(
      await inherited({
        tip: async () => tip,
        jobs: async () => {
          tip = "d".repeat(40);
          return jobs(RAN);
        },
      }),
    ).toEqual([]);
  });

  it("記録された合成コミットの親が違えば、1 つも引き継がない", async () => {
    expect(
      await inherited({
        commit: async (sha) => (sha === MERGE ? { ...TRIAL, parents: [PARENT, TIP] } : RETAKE),
      }),
    ).toEqual([]);
  });

  it("base が記録されていても合成コミットの記録が無ければ引き継がない", async () => {
    const withoutMerge = [
      { name: "static", state: "passed" as const, steps: [baseMark(TIP)] },
      ...RAN.slice(1),
    ];

    expect(await inherited({ jobs: async () => jobs(withoutMerge) })).toEqual([]);
  });

  it("親の合成コミットに外部検査の失敗があれば、引き継ぎを証明できない", async () => {
    await expect(
      inherited({
        verifyExternal: async (sha) => {
          if (sha !== MERGE) throw new Error("ほかのコミットを読みました");
          throw new Error("外部検査が失敗しました");
        },
      }),
    ).rejects.toThrow("外部検査が失敗しました");
  });

  it("GitHub の答えを読めなければ投げる", async () => {
    await expect(
      inherited({
        tip: async () => {
          throw new Error("読めません");
        },
      }),
    ).rejects.toThrow("読めません");
  });
});
