import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap } from "yaml";

import { REJUDGING_WORKFLOWS, SCANS } from "./ci-verdict/verdict";
import { startsOnPullRequest } from "./lib/workflow-cancellation";
import {
  listWorkflowFiles,
  parseWorkflowDocument,
  readJobId,
  readWorkflowMaps,
} from "./lib/workflow-files";

const ROOT = resolve(import.meta.dirname, "..");
/** code scanning へ報告を送る action。 */
const REPORTING = /^github\/codeql-action\/(analyze|upload-sarif)@/;

type WorkflowStep = { readonly name?: string; readonly uses?: string };

const STEPS = SCANS.flatMap(({ workflow, scan, report }) => [
  { workflow, ...scan },
  { workflow, ...report },
]);

const workflows = listWorkflowFiles(ROOT)
  .map((file) => {
    const doc = parseWorkflowDocument(file, readFileSync(join(ROOT, file), "utf8"));
    const { root, jobs } = readWorkflowMaps(file, doc);
    const { on } = root.toJS(doc);

    return {
      file,
      onPullRequest: startsOnPullRequest(on),
      on,
      jobs: jobs.items.map(({ key, value }) => {
        const job = isMap(value) ? value.toJS(doc) : {};
        const steps: readonly WorkflowStep[] = job.steps ?? [];

        return { id: readJobId(file, key), name: job.name, strategy: job.strategy, steps };
      }),
    };
  })
  .filter(({ onPullRequest }) => onPullRequest);

describe("ci-verdict が前提にする workflow", () => {
  // ----- 正常系 -----
  it("走査の一覧が、PR で動いて code scanning へ報告を送る workflow と一致する", () => {
    const reporting = workflows
      .filter(({ jobs }) =>
        jobs.some(({ steps }) => steps.some(({ uses }) => REPORTING.test(uses ?? ""))),
      )
      .map(({ file }) => file);

    expect(reporting.length).toBeGreaterThan(0);
    expect(SCANS.map(({ workflow }) => workflow).sort()).toEqual(reporting.sort());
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

  it.each(SCANS)("$workflow は、PR の種類や path で起動を絞っていない", ({ workflow }) => {
    const { on } = workflows.find(({ file }) => file === workflow) ?? {};

    expect(on).toHaveProperty("pull_request", null);
  });

  it("いちばん新しい run だけで決める workflow は、どれも実在する", () => {
    expect(workflows.map(({ file }) => file)).toEqual(
      expect.arrayContaining([...REJUDGING_WORKFLOWS]),
    );
  });
});
