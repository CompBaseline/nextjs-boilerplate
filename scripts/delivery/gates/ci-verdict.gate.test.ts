import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap } from "yaml";
import { REJUDGING_WORKFLOWS } from "../../lib/actions-runs";
import { baseMark, SCOPING_JOB } from "../../lib/judged-base";
import { startsOnPullRequest } from "../../lib/workflow-cancellation";
import {
  listWorkflowFiles,
  parseWorkflowDocument,
  readJobId,
  readWorkflowMaps,
} from "../../lib/workflow-files";
import { type Reading, readScanSteps } from "../ci-verdict/answers";
import { SCANS, verdictOf } from "../ci-verdict/verdict";

const ROOT = resolve(import.meta.dirname, "../../..");
/** code scanning へ報告を送る action。 */
const REPORTING = /^github\/codeql-action\/(analyze|upload-sarif)@/;

type WorkflowStep = {
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly "continue-on-error"?: boolean;
};
type Job = {
  readonly name?: string;
  readonly strategy?: unknown;
  readonly uses?: string;
  readonly "continue-on-error"?: boolean;
  readonly steps?: readonly WorkflowStep[];
};
type Listed = Pick<Job, "name" | "strategy"> & {
  readonly id: string;
  readonly steps: readonly WorkflowStep[];
};

const CI = ".github/workflows/ci.yaml";

const STEPS = SCANS.flatMap(({ workflow, scan, report }) => [
  { workflow, ...scan },
  { workflow, ...report },
]);

/** 走査をする workflow。1 つが複数の走査を持つことがある。 */
const SCANNING = new Set(SCANS.map(({ workflow }) => workflow));

const definitions = new Map(
  listWorkflowFiles(ROOT).map((file) => {
    const doc = parseWorkflowDocument(file, readFileSync(join(ROOT, file), "utf8"));
    const { root, jobs } = readWorkflowMaps(file, doc);
    const { on } = root.toJS(doc);

    return [
      file,
      {
        on,
        jobs: jobs.items.map(({ key, value }) => ({
          id: readJobId(file, key),
          job: (isMap(value) ? value.toJS(doc) : {}) as Job,
        })),
      },
    ];
  }),
);

/** run の job を並べる。呼ばれた側の job は、GitHub が付ける「呼ぶ job / 呼ばれた job」の名前で並べる。 */
const jobsIn = (file: string, prefix = ""): readonly Listed[] =>
  (definitions.get(file)?.jobs ?? []).flatMap(({ id, job }) =>
    job.uses === undefined
      ? [{ id: `${prefix}${id}`, name: job.name, strategy: job.strategy, steps: job.steps ?? [] }]
      : jobsIn(job.uses.replace(/^\.\//, ""), `${prefix}${job.name ?? id} / `),
  );

const workflows = [...definitions]
  .filter(([, { on }]) => startsOnPullRequest(on))
  .map(([file, { on }]) => ({ file, on, jobs: jobsIn(file) }));

describe("ci-verdict が前提にする workflow", () => {
  // ----- 正常系 -----
  it("走査の一覧が、PR で動いて code scanning へ報告を送る workflow と一致する", () => {
    const reporting = workflows
      .filter(({ jobs }) =>
        jobs.some(({ steps }) => steps.some(({ uses }) => REPORTING.test(uses ?? ""))),
      )
      .map(({ file }) => file);

    expect(reporting.length).toBeGreaterThan(0);
    expect([...SCANNING].sort()).toEqual(reporting.sort());
  });

  it("code scanning へ報告を送る step の全部が、走査の一覧にある", () => {
    const sending = [...SCANNING].flatMap((workflow) =>
      jobsIn(workflow).flatMap(({ id, steps }) =>
        steps
          .filter(({ uses }) => REPORTING.test(uses ?? ""))
          .map(({ name }) => `${workflow} ${id} ${name}`),
      ),
    );

    expect(
      SCANS.map(({ workflow, report }) => `${workflow} ${report.job} ${report.name}`).sort(),
    ).toEqual(sending.sort());
  });

  it.each(STEPS)("$workflow の「$name」が、一覧に書いた job に 1 つだけある", (step) => {
    const jobs = workflows.find(({ file }) => file === step.workflow)?.jobs ?? [];
    const steps = jobs.find(({ id }) => id === step.job)?.steps ?? [];

    expect(steps.filter(({ name }) => name === step.name)).toHaveLength(1);
  });

  it.each(SCANS)("$check の報告を送る step は、code scanning へ送る action を呼ぶ", (scan) => {
    const jobs = workflows.find(({ file }) => file === scan.workflow)?.jobs ?? [];
    const steps = jobs.find(({ id }) => id === scan.report.job)?.steps ?? [];

    expect(steps.find(({ name }) => name === scan.report.name)?.uses).toMatch(REPORTING);
  });

  it.each(STEPS)("$workflow の $job は表示名を変えておらず、ID で見分けられる", (step) => {
    const jobs = workflows.find(({ file }) => file === step.workflow)?.jobs ?? [];
    const job = jobs.find(({ id }) => id === step.job);

    expect(job).toMatchObject({ name: undefined, strategy: undefined });
  });

  it("CI は、合成コミットの親と一致した base SHA を step の名前に 1 つだけ残す", () => {
    const job = jobsIn(CI).find(({ id }) => id === SCOPING_JOB);
    const marks = job?.steps.filter(
      ({ name }) => name === baseMark(`\${{ github.event.pull_request.base.sha }}`),
    );

    expect(job).toMatchObject({ name: undefined, strategy: undefined });
    expect(marks).toHaveLength(1);
    expect(marks?.[0]?.if).toBe("steps.judged-input.outputs.matched == 'true'");
    expect(marks?.[0]?.["continue-on-error"]).toBeUndefined();
  });

  it.each([...SCANNING])("%s は、PR の種類や path で起動を絞っていない", (workflow) => {
    const { on } = workflows.find(({ file }) => file === workflow) ?? {};

    expect(on).toHaveProperty("pull_request", null);
  });

  it.each(SCANS)(
    "$check の走査の job が run に無ければ、送ったとも、飛ばされたとも答えない",
    (scan) => {
      const others = [{ id: 1, name: "static", conclusion: "success", steps: [] }];

      expect(() => readScanSteps([{ total_count: others.length, jobs: others }], scan)).toThrow(
        `job の ${scan.scan.job} がありません`,
      );
    },
  );

  it.each(SCANS)("$check の走査と報告は、run の job から、したか飛ばしたかを読める", (scan) => {
    const page = (conclusion: string) => {
      const names = [...new Set([scan.scan.job, scan.report.job])];
      const stepsOf = (job: string) =>
        [scan.scan, scan.report]
          .filter((step) => step.job === job)
          .map(({ name }) => ({ name, conclusion }));

      return {
        total_count: names.length,
        jobs: names.map((name, index) => ({
          id: index + 1,
          name,
          conclusion,
          steps: stepsOf(name),
        })),
      };
    };

    expect(readScanSteps([page("success")], scan)).toEqual({ scanned: true, reported: true });
    expect(readScanSteps([page("skipped")], scan)).toEqual({ scanned: false, reported: false });
  });

  it("結果を受け取れなかった検査があって heavy-report が落ちたら、CI の失敗として不可と答える", () => {
    const { job } = definitions.get(CI)?.jobs.find(({ id }) => id === "heavy-report") ?? {};
    const head = "a".repeat(40);
    const reading: Reading = {
      pull: {
        number: 7,
        open: true,
        fork: false,
        mine: true,
        mergeability: "clean",
        autoMerge: false,
        head: { name: "feature/a", sha: head },
        base: { name: "release/v1.0.0", sha: "b".repeat(40) },
      },
      mergeCommit: "c".repeat(40),
      behind: 0,
      runs: [
        {
          id: 1,
          head,
          workflow: CI,
          state: "failed",
          attempt: 1,
          createdAt: "2026-01-01T00:00:00Z",
          pullRequests: [7],
        },
      ],
      unowned: [],
      checks: [],
      statuses: [],
      stale: [],
      unresolved: 0,
    };

    expect(job?.["continue-on-error"]).toBeUndefined();
    expect(job?.steps?.at(-1)?.name).toBe("Fail if a check that ran left no result");
    expect(job?.steps?.at(-1)?.["continue-on-error"]).toBeUndefined();
    expect(
      verdictOf(
        { reading, later: reading, unreported: [], judged: true, unconfirmed: [] },
        Date.parse("2026-01-01T01:00:00Z"),
      ).reasons,
    ).toEqual([expect.stringMatching(/^失敗: ci（run 1）/)]);
  });

  it("いちばん新しい run だけで決める workflow は、どれも実在する", () => {
    expect(workflows.map(({ file }) => file)).toEqual(
      expect.arrayContaining([...REJUDGING_WORKFLOWS]),
    );
  });
});
