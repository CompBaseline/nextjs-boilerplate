import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isMap } from "yaml";

import { APPROVAL_WORKFLOW, SCANS } from "./ci-verdict/verdict";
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

type Step = { readonly name?: string; readonly uses?: string };

const workflows = listWorkflowFiles(ROOT)
  .map((file) => {
    const doc = parseWorkflowDocument(file, readFileSync(join(ROOT, file), "utf8"));
    const { root, jobs } = readWorkflowMaps(file, doc);

    return {
      file,
      onPullRequest: startsOnPullRequest(root.toJS(doc).on),
      jobs: jobs.items.map(({ key, value }) => {
        const job = isMap(value) ? value.toJS(doc) : {};
        const steps: readonly Step[] = job.steps ?? [];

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

  it.each(SCANS)("$check の走査の step が、一覧に書いた job に 1 つだけある", (scan) => {
    const jobs = workflows.find(({ file }) => file === scan.workflow)?.jobs ?? [];
    const steps = jobs.find(({ id }) => id === scan.job)?.steps ?? [];

    expect(steps.filter(({ name }) => name === scan.step)).toHaveLength(1);
  });

  it.each(SCANS)("$check の job は表示名を変えておらず、ID で見分けられる", (scan) => {
    const jobs = workflows.find(({ file }) => file === scan.workflow)?.jobs ?? [];
    const job = jobs.find(({ id }) => id === scan.job);

    expect(job).toMatchObject({ name: undefined, strategy: undefined });
  });

  it("承認の workflow がある", () => {
    expect(workflows.map(({ file }) => file)).toContain(APPROVAL_WORKFLOW);
  });
});
